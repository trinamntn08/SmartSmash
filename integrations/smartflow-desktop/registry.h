#pragma once
#include <smartflow/stepRegistry.h>
#include <smartflow/workflowWorkspaceWidget.h>
class QStatusBar;

QString integerIssue(const smartflow::Object& graph, const smartflow::Array& catalog);
void watchIntegerParameters(smartflow::WorkflowWorkspaceWidget& editor, QStatusBar& status,
                            const smartflow::Array& catalog);

smartflow::Registry createRegistry(const smartflow::Array& catalog, const QString& node, const QString& worker);
bool unavailable(const QJsonValue& value);
