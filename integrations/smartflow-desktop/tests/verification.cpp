#include "verification.h"

#include <smartflow/componentStorage.h>
#include <smartflow/workspaceData.h>
#include <QCoreApplication>
#include <QDir>
#include <QJsonDocument>
#include <QSaveFile>
#include <QTimer>
#include <stdexcept>

using namespace smartflow;

void verify(WorkflowWorkspaceWidget& editor, const QString& destination, bool cancelOnProgress)
{
    const QDir output{destination};
    if (!output.mkpath("."))
        throw std::runtime_error("Could not create the verification directory.");
    const Object saved{editor.workspace()};
    Object moved{saved};
    auto positions{saved.value("positions").toObject()};
    auto first{positions.begin().value().toObject()};
    first["x"] = first.value("x").toDouble() == 42 ? 43 : 42;
    positions.begin().value() = first;
    moved["positions"] = positions;
    if (!editor.loadDocument(moved))
        throw std::runtime_error("The editor rejected a layout edit.");
    editor.undo();
    if (editor.workspace() != saved)
        throw std::runtime_error("Undo did not restore the imported workspace.");
    editor.redo();
    if (editor.workspace() != moved)
        throw std::runtime_error("Redo lost the edited layout.");
    editor.undo();
    Object workspace{editor.workspace()};
    workspace["graph"] = graphForFile(editor.activeGraph());
    writeFile(output.filePath("graph.json"), workspace.value("graph").toObject());
    writeFile(output.filePath("workspace.json"), workspace);

    if (cancelOnProgress)
        QObject::connect(&editor, &WorkflowWorkspaceWidget::progress, &editor,
                         [&editor](const Object& snapshot)
                         {
                             const auto nodes{snapshot.value("nodes").toObject()};
                             for (const QJsonValue node : nodes)
                             {
                                 const double fraction{node.toObject().value("fraction").toDouble()};
                                 if (fraction > 0 && fraction < 1)
                                 {
                                     editor.cancel();
                                     break;
                                 }
                             }
                         });
    QObject::connect(
        &editor, &WorkflowWorkspaceWidget::finished, &editor,
        [output, cancelOnProgress](const Object& run)
        {
            // Run reports can be larger than Sandbox's 16 MiB portable document limit.
            QSaveFile report{output.filePath("run.json")};
            const QByteArray bytes{QJsonDocument(run).toJson(QJsonDocument::Compact)};
            if (!report.open(QIODevice::WriteOnly) || report.write(bytes) != bytes.size() || !report.commit())
                QCoreApplication::exit(2);
            else
                QCoreApplication::exit(run.value("phase") == (cancelOnProgress ? "cancelled" : "complete") ? 0 : 1);
        });
    QTimer::singleShot(0, &editor, &WorkflowWorkspaceWidget::start);
    QTimer::singleShot(300000, &editor, [] { QCoreApplication::exit(3); });
}
