#include "registry.h"
#include "tests/verification.h"

#include <smartflow/workflowWorkspaceWidget.h>
#include <smartflow/workspaceData.h>
#include <QApplication>
#include <QCommandLineParser>
#include <QFileDialog>
#include <QFileSystemWatcher>
#include <QLabel>
#include <QMainWindow>
#include <QPushButton>
#include <QStatusBar>
#include <QToolBar>
#include <QUuid>
#include <cstdio>
#include <stdexcept>
#include <windows.h>

using namespace smartflow;

namespace
{
void connectRecording(QMainWindow& window, WorkflowWorkspaceWidget& editor, const QString& initial)
{
    QToolBar* bar{window.addToolBar("Recording")};
    bar->setMovable(false);
    auto open{new QPushButton("&Open recording...", bar)};
    auto name{new QLabel(bar)};
    name->setTextFormat(Qt::PlainText);
    name->setMargin(6);
    auto watcher{new QFileSystemWatcher(bar)};
    bar->addWidget(open);
    bar->addWidget(name);

    const auto select = [watcher, name, &editor](const QString& input)
    {
        const QString path{input.isEmpty() ? QString{} : QFileInfo(input).absoluteFilePath()};
        if (!watcher->files().isEmpty())
            watcher->removePaths(watcher->files());
        if (path.isEmpty() || !QFileInfo(path).isFile() || !watcher->addPath(path))
        {
            name->setText(path.isEmpty() ? "Choose a local H.264 recording." : "Cannot open this recording.");
            name->setToolTip({});
            editor.setInputContext({});
            return;
        }
        name->setText(QFileInfo(path).fileName());
        name->setToolTip(path);
        editor.setInputContext({{"recording", path}, {"revision", QUuid::createUuid().toString()}});
    };
    QObject::connect(open, &QPushButton::clicked, &window,
                     [&window, select]
                     {
                         const QString path{QFileDialog::getOpenFileName(&window, "Open recording", {},
                                                                         "H.264 recording (*.mp4 *.m4v *.mov)")};
                         if (!path.isEmpty())
                             select(path);
                     });
    QObject::connect(watcher, &QFileSystemWatcher::fileChanged, &editor,
                     [name, select](const QString& path)
                     {
                         if (path == name->toolTip())
                         {
                             select({});
                             name->setText("Recording changed. Open it again to refresh the analysis.");
                         }
                     });
    QObject::connect(&editor, &WorkflowWorkspaceWidget::lastRunInvalidated, window.statusBar(),
                     &QStatusBar::clearMessage);
    QObject::connect(&editor, &WorkflowWorkspaceWidget::finished, &window,
                     [&window](const Object& run)
                     {
                         const auto outputs{run.value("outputs").toObject()};
                         for (auto it{outputs.constBegin()}; it != outputs.constEnd(); ++it)
                             if (unavailable(it.value()))
                             {
                                 window.statusBar()->showMessage(it.key() + " unavailable. " +
                                                                 it.value().toObject().value("reason").toString());
                                 break;
                             }
                     });
    select(initial);
}
} // namespace

int main(int argc, char** argv)
{
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    QApplication app{argc, argv};
    QCommandLineParser options;
    options.addHelpOption();
    options.addOptions({
        {"catalog", "Trusted step catalog and presets.", "json"},
        {"node", "Node executable.", "path"},
        {"worker", "Trusted analysis script.", "path"},
        {"recording", "Local recording.", "video"},
        {"graph", "Initial workflow or workspace.", "json"},
        {"verify", "Run once and save the graph, workspace and report.", "directory"},
        {"cancel-on-progress", "Test cancellation on the first progress update."},
    });
    options.process(app);
    try
    {
        const Object config{readFile(options.value("catalog"))};
        WorkflowWorkspaceWidgetOptions settings;
        const auto catalog = config.value("catalog").toArray();
        settings.registry = createRegistry(catalog, options.value("node"), options.value("worker"));
        const auto presets{config.value("presets").toObject()};
        for (const QString& key : presets.keys())
            settings.presets.insert(key, presets.value(key).toObject());
        const WorkspaceData initial{options.isSet("graph")
                                        ? readFile(options.value("graph"))
                                        : settings.presets.value(config.value("initial").toString())};
        const bool checking{options.isSet("verify")};
        const QString issue{settings.registry.draftParameterIssue(initial.graph(), DraftFields::Integers)};
        if (!issue.isEmpty())
            throw std::runtime_error(issue.toStdString());
        if (checking)
        {
            const QStringList issues{initial.issues(settings.registry)};
            if (!issues.isEmpty())
                throw std::runtime_error(issues.join(" ").toStdString());
        }
        settings.initialWorkflowData = initial.workspace();
        QMainWindow window;
        window.setWindowTitle("SmartSmash | SmartFlow Sandbox");
        window.setAttribute(Qt::WA_DontShowOnScreen, checking);
        auto editor{new WorkflowWorkspaceWidget(std::move(settings), &window)};
        window.setCentralWidget(editor);
        connectRecording(window, *editor, options.value("recording"));
        window.resize(1280, 800);
        window.show();
        if (checking)
            verify(*editor, options.value("verify"), options.isSet("cancel-on-progress"));
        return app.exec();
    }
    catch (const std::exception& e)
    {
        std::fprintf(stderr, "%s\n", e.what());
        return 2;
    }
}
