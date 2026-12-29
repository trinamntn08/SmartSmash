#include "../registry.h"
#include <smartflow/workflowWorkspaceWidget.h>
#include <QApplication>
#include <QJsonDocument>
#include <QKeyEvent>
#include <QLineEdit>
#include <QMainWindow>
#include <QStatusBar>
#include <cstdio>

using namespace smartflow;

int main(int argc, char** argv)
{
    QApplication app{argc, argv};
    const auto catalog = QJsonDocument::fromJson(R"([
      {"contract":{"id":"frames.plan","version":1},"title":"Sample frames","inputs":{},
       "output":{"port":"plan","schema":"plan@1"},
       "algorithms":[{"ref":{"id":"sample","version":1},"defaults":{"periodUs":166667},
                      "parameters":{"periodUs":{"integer":true,"min":1,"max":10000000,"label":"Period"}}}]}
    ])")
                             .array();
    const Object node{{"id", "samples"},
                      {"stepType", ref("frames.plan")},
                      {"algorithm", ref("sample")},
                      {"params", Object{{"periodUs", 166667}}}};
    WorkflowWorkspaceWidgetOptions options;
    options.registry = createRegistry(catalog, {}, {});
    Object first{node};
    first["id"] = "other";
    options.initialWorkflowData = {
        {"schemaVersion", 2}, {"id", "test"}, {"nodes", Array{first, node}}, {"edges", Array{}}};
    QMainWindow window;
    window.setAttribute(Qt::WA_DontShowOnScreen);
    auto editor{new WorkflowWorkspaceWidget(options, &window)};
    window.setCentralWidget(editor);
    watchIntegerParameters(*editor, *window.statusBar(), catalog);
    window.show();
    if (!editor->selectNode("samples"))
        return 4;
    const Object before{editor->activeGraph()};
    QLineEdit* field{editor->findChild<QLineEdit*>("param-periodUs")};
    if (!field)
        return 2;
    field->selectAll();
    for (QChar ch : QString("166667.5"))
        field->insert(ch);
    QKeyEvent enter{QEvent::KeyPress, Qt::Key_Return, Qt::NoModifier};
    QApplication::sendEvent(field, &enter);
    bool valid{true};
    if (editor->activeGraph() != before || field->text() != "166667" ||
        !window.statusBar()->currentMessage().contains("integer"))
    {
        std::fprintf(stderr, "Fractional edit was not refused with feedback. Field now %s.\n",
                     qPrintable(field->text()));
        valid = false;
    }
    if (valid)
    {
        field->selectAll();
        field->insert("166668");
        QApplication::sendEvent(field, &enter);
        const Object changed{editor->activeGraph()};
        field = editor->findChild<QLineEdit*>("param-periodUs");
        if (changed == before || !field || field->text() != "166668")
            return 5;
        field->selectAll();
        field->insert("166667.5");
        QApplication::sendEvent(field, &enter);
        if (editor->activeGraph() != changed || field->text() != "166668")
            return 6;
    }
    const Step* step{options.registry.step(ref("frames.plan"))};
    const Method* method{options.registry.method(step, ref("sample"))};
    Invocation invocation;
    invocation.params = {{"periodUs", 166667.5}};
    try
    {
        method->run(invocation);
        return 3;
    }
    catch (const std::exception& error)
    {
        if (!QString::fromUtf8(error.what()).contains("integer"))
        {
            std::fprintf(stderr, "Missing integer check before execution. Got %s\n", error.what());
            valid = false;
        }
    }
    return valid ? 0 : 1;
}
