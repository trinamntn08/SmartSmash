#pragma once
#include <smartflow/stepRegistry.h>

QString integerIssue(const smartflow::Object& graph, const smartflow::Registry& registry);
smartflow::Registry createRegistry(const smartflow::Array& catalog, const QString& node, const QString& worker);
bool unavailable(const QJsonValue& value);
