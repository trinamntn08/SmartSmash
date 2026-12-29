#pragma once
#include <smartflow/stepRegistry.h>

smartflow::Registry createRegistry(const smartflow::Array& catalog, const QString& node, const QString& worker);
bool unavailable(const QJsonValue& value);
