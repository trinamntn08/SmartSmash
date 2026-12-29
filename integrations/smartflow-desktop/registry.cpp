#include "registry.h"

#include <smartflow/processOperation.h>
#include <stdexcept>
#include <utility>

using namespace smartflow;

bool unavailable(const QJsonValue& value)
{
    const QString status{value.toObject().value("status").toString()};
    return status == "insufficient-evidence" || status == "unsupported-input" || status == "blocked";
}

namespace
{
// Drafts may have incomplete wiring and unavailable steps. Check only integer fields from known methods here.
QString integerIssue(const Object& params, const QList<Parameter>& parameters)
{
    for (const Parameter& field : parameters)
    {
        const Number* number{std::get_if<Number>(&field.kind)};
        if (number && number->integer && params.contains(field.name))
        {
            const QString issue{field.typeIssue(params.value(field.name))};
            if (!issue.isEmpty())
                return issue;
        }
    }
    return {};
}

QJsonValue invoke(const QString& node, const QString& worker, const Object& request, const Invocation& call)
{
    Object result;
    const auto receive = [&](const Object& update)
    {
        if (!result.isEmpty())
            throw std::runtime_error("Unexpected data after the final analysis result.");
        if (update.contains("status"))
            result = update;
        else if (update.value("progress").isDouble())
            call.progress(update.value("progress").toDouble());
        else if (update.contains("preview"))
            call.publish(update.value("preview"));
        else
            throw std::runtime_error("The analysis worker returned an invalid update.");
    };
    // The trusted script waits for stdin so the Windows job owns every decoder it starts.
    const ProcessExit exit{runProcess({node, {worker}, true}, request, call, receive)};
    if (exit.state == ProcessExit::Cancelled)
        return {};
    if (exit.state == ProcessExit::FailedToStart)
        throw std::runtime_error(exit.error.toStdString());
    if (exit.succeeded())
    {
        if (result.value("status") == "ok" && result.contains("value"))
            return result.value("value");
        if (unavailable(result) && result.value("reason").isString())
            return result;
    }
    const QString error{result.value("reason").toString("The analysis worker stopped without a valid result.")};
    throw std::runtime_error(error.toStdString());
}

Parameter parameter(const QString& name, const QJsonValue& value, const Object& rule)
{
    const QString label{rule.value("label").toString(name)};
    if (value.isDouble())
    {
        Number number{value.toDouble()};
        number.integer = rule.value("integer").toBool();
        if (rule.value("min").isDouble())
            number.min = rule.value("min").toDouble();
        if (rule.value("max").isDouble())
            number.max = rule.value("max").toDouble();
        return {name, label, number};
    }
    if (value.isBool())
        return {name, label, Toggle{value.toBool()}};
    if (value.isString())
        return {name, label, Text{value.toString()}};
    return {name, label, Json{value}};
}
} // namespace

QString integerIssue(const Object& graph, const Registry& registry)
{
    for (const QJsonValue entry : graph.value("nodes").toArray())
    {
        const auto node{entry.toObject()};
        const Step* step{registry.step(node.value("stepType").toObject())};
        const Method* method{registry.method(step, node.value("algorithm").toObject())};
        if (!method)
            continue;
        const QString issue{integerIssue(node.value("params").toObject(), method->parameters)};
        if (!issue.isEmpty())
            return node.value("id").toString() + " " + issue;
    }
    return {};
}

Registry createRegistry(const Array& catalog, const QString& node, const QString& worker)
{
    Registry registry;
    for (const QJsonValue item : catalog)
    {
        const auto definition{item.toObject()};
        const auto contract{definition.value("contract").toObject()};
        const auto output{definition.value("output").toObject()};
        const auto inputs{definition.value("inputs").toObject()};
        Step step;
        step.id = contract.value("id").toString();
        step.version = contract.value("version").toInteger();
        step.title = definition.value("title").toString(step.id);
        step.outputs.append({output.value("port").toString(), output.value("schema").toString()});
        for (const QString& name : inputs.keys())
        {
            const auto port{inputs.value(name).toObject()};
            step.inputs.append({name, port.value("schema").toString(), port.value("optional").toBool()});
        }
        for (const QJsonValue entry : definition.value("algorithms").toArray())
        {
            const auto spec{entry.toObject()};
            const auto algorithm{spec.value("ref").toObject()};
            const auto values{spec.value("defaults").toObject()};
            const auto rules{spec.value("parameters").toObject()};
            Method method;
            method.id = algorithm.value("id").toString();
            method.version = algorithm.value("version").toInteger();
            method.title = spec.value("title").toString(method.id);
            for (const QString& key : values.keys())
                method.parameters.append(parameter(key, values.value(key), rules.value(key).toObject()));
            method.run = [node, worker, contract, algorithm, parameters = method.parameters,
                          ports = step.inputs](const Invocation& call) -> QJsonValue
            {
                const QString issue{integerIssue(call.params, parameters)};
                if (!issue.isEmpty())
                    throw std::runtime_error(issue.toStdString());
                const QString recording{call.context.value("recording").toString()};
                if (recording.isEmpty())
                    throw std::runtime_error("Open a recording before running the workflow.");
                Object supplied{call.inputs};
                for (const Port& port : ports)
                {
                    if (!unavailable(supplied.value(port.name)))
                        continue;
                    const auto missing{supplied.take(port.name).toObject()};
                    if (!port.optional)
                        return Object{{"status", "blocked"}, {"reason", missing.value("reason")}};
                }
                return invoke(node, worker,
                              {{"recording", recording},
                               {"contract", contract},
                               {"algorithm", algorithm},
                               {"params", call.params},
                               {"inputs", supplied}},
                              call);
            };
            step.methods.append(std::move(method));
        }
        registry.add(std::move(step));
    }
    return registry;
}
