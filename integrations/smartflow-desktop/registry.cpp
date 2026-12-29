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
QString failureReason(const Object& result)
{
    return result.value("reason").toString("The analysis worker stopped without a valid result.");
}

QJsonValue invoke(const QString& node, const QString& worker, const Object& request, const Invocation& call)
{
    const auto failure = [](const ProcessExit& exit, const Object& result)
    { return exit.state == ProcessExit::FailedToStart ? exit.error : failureReason(result); };
    const ProcessProtocol protocol{"status", "The analysis worker returned an invalid update.",
                                   "Unexpected data after the final analysis result.", failure};
    // The trusted script waits for stdin so the Windows job owns every decoder it starts.
    const Object result{runProcessResult({node, {worker}, true}, request, call, protocol)};
    if (result.isEmpty())
        return {};
    if (result.value("status") == "ok" && result.contains("value"))
        return result.value("value");
    if (unavailable(result) && result.value("reason").isString())
        return result;
    throw std::runtime_error(failureReason(result).toStdString());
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
                const QString issue{draftParameterIssue(parameters, call.params, DraftFields::Integers)};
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
