#include "registry.h"

#include <QJsonDocument>
#include <QLineEdit>
#include <QProcess>
#include <QStatusBar>
#include <QValidator>
#include <cmath>
#include <memory>
#include <stdexcept>
#include <windows.h>

using namespace smartflow;

bool unavailable(const QJsonValue& value)
{
    const QString status{value.toObject().value("status").toString()};
    return status == "insufficient-evidence" || status == "unsupported-input" || status == "blocked";
}

namespace
{
Object settingsFor(const Object& node, const Array& catalog)
{
    for (const QJsonValue entry : catalog)
    {
        const auto step{entry.toObject()};
        if (step.value("contract") != node.value("stepType"))
            continue;
        for (const QJsonValue method : step.value("algorithms").toArray())
            if (method.toObject().value("ref") == node.value("algorithm"))
                return method.toObject().value("parameters").toObject();
    }
    return {};
}

QString checkIntegers(const Object& params, const Object& rules)
{
    for (const QString& name : params.keys())
    {
        const QJsonValue value{params.value(name)};
        if (rules.value(name).toObject().value("integer").toBool() &&
            (!value.isDouble() || std::trunc(value.toDouble()) != value.toDouble()))
            return name + " must be an integer.";
    }
    return {};
}

// Keep the entire draft, including the decimal point. Discarding just the point
// would turn a typed 166667.5 into an apparently valid 1666675.
class IntegerValidator final : public QValidator
{
  public:
    IntegerValidator(QLineEdit& field, QStatusBar& status)
        : QValidator(&field), saved{field.text()}, status{status}, label{field.accessibleName()}
    {
        field.setAccessibleDescription("Enter an integer.");
        field.setValidator(this);
        QObject::connect(&field, &QLineEdit::textEdited, &field,
                         [&field]
                         {
                             // Sandbox can finish a focused draft directly when hiding the panel.
                             if (!field.hasAcceptableInput())
                                 field.setModified(false);
                         });
    }

    State validate(QString& text, int&) const override
    {
        bool ok{false};
        const double value{text.toDouble(&ok)};
        return ok && std::trunc(value) != value ? Intermediate : Acceptable;
    }

    void fixup(QString& text) const override
    {
        text = saved;
        status.showMessage(label + " must be an integer. Previous value restored.", 8000);
    }

  private:
    const QString saved;
    QStatusBar& status;
    const QString label;
};

using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;

// The trusted worker waits for the invocation on stdin before starting a decoder.
// Put it in a kill-on-close job before sending anything, including a recording path.
Handle protectTree(QProcess& child)
{
    Handle job{CreateJobObjectW(nullptr, nullptr), CloseHandle};
    Handle process{OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, FALSE, DWORD(child.processId())), CloseHandle};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !process ||
        !SetInformationJobObject(job.get(), JobObjectExtendedLimitInformation, &limits, sizeof(limits)) ||
        !AssignProcessToJobObject(job.get(), process.get()))
        throw std::runtime_error("Could not start the analysis worker with cancellation support.");
    return job;
}

QJsonValue invoke(const QString& node, const QString& worker, const Object& request, const Invocation& call)
{
    QProcess child;
    child.setStandardErrorFile(QProcess::nullDevice());
    child.start(node, {worker});
    if (!child.waitForStarted())
        throw std::runtime_error(child.errorString().toStdString());
    const Handle job{protectTree(child)};
    child.write(QJsonDocument(request).toJson(QJsonDocument::Compact));
    child.closeWriteChannel();

    Object result;
    do
    {
        if (call.cancelled())
        {
            TerminateJobObject(job.get(), 1);
            child.waitForFinished();
            return {};
        }
        child.waitForFinished(25);
        while (child.canReadLine() || (child.state() == QProcess::NotRunning && child.bytesAvailable()))
        {
            const auto update{QJsonDocument::fromJson(child.readLine()).object()};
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
        }
    } while (child.state() != QProcess::NotRunning);

    if (child.exitStatus() == QProcess::NormalExit && !child.exitCode())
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

QString integerIssue(const Object& graph, const Array& catalog)
{
    for (const QJsonValue entry : graph.value("nodes").toArray())
    {
        const auto node{entry.toObject()};
        const QString issue{checkIntegers(node.value("params").toObject(), settingsFor(node, catalog))};
        if (!issue.isEmpty())
            return node.value("id").toString() + " " + issue;
    }
    return {};
}

void watchIntegerParameters(WorkflowWorkspaceWidget& editor, QStatusBar& status, const Array& catalog)
{
    // The pinned Sandbox Number has bounds only. Reattach to the current
    // inspector when the SDK rebuilds it after a selection, edit or undo.
    const auto refresh = [&editor, &status, catalog]
    {
        const Object graph{editor.activeGraph()};
        const QString issue{integerIssue(graph, catalog)};
        if (!issue.isEmpty())
            status.showMessage(issue, 8000);
        const QJsonValue selection{editor.workspace().value("selection")};
        for (const QJsonValue entry : graph.value("nodes").toArray())
        {
            const auto node{entry.toObject()};
            if (node.value("id") != selection)
                continue;
            const Object rules{settingsFor(node, catalog)};
            for (const QString& name : rules.keys())
            {
                const auto rule{rules.value(name).toObject()};
                if (!rule.value("integer").toBool())
                    continue;
                QLineEdit* field{editor.findChild<QLineEdit*>("param-" + name)};
                if (field && !field->validator() && field->accessibleName() == rule.value("label").toString(name))
                    new IntegerValidator(*field, status);
            }
        }
    };
    QObject::connect(&editor, &WorkflowWorkspaceWidget::selectionChanged, &status, refresh);
    QObject::connect(&editor, &WorkflowWorkspaceWidget::workspaceChanged, &status, refresh);
    refresh();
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
            method.run = [node, worker, contract, algorithm, rules,
                          ports = step.inputs](const Invocation& call) -> QJsonValue
            {
                const QString issue{checkIntegers(call.params, rules)};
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
