#pragma once

#include "IdIndex.h"

#include <cstdint>
#include <limits>
#include <set>
#include <string>
#include <nlohmann/json.hpp>

namespace OSV::RunResult
{
	inline bool IsFlag(const nlohmann::json& a_value)
	{
		if (a_value.is_number_unsigned()) return a_value.get<std::uint64_t>() <= std::numeric_limits<std::int32_t>::max();
		if (!a_value.is_number_integer()) return false;
		const auto value = a_value.get<std::int64_t>();
		return value >= std::numeric_limits<std::int32_t>::min() && value <= std::numeric_limits<std::int32_t>::max();
	}

	inline nlohmann::json Flags(const nlohmann::json& a_end)
	{
		auto flags = nlohmann::json::object();
		const auto it = a_end.find("resultFlags");
		if (it == a_end.end() || !it->is_object()) return flags;
		std::set<std::string> seen;
		for (const auto& [key, value] : it->items()) {
			const auto id = FoldId(key);
			if (!seen.insert(id).second) flags.erase(id);
			else if (!id.empty() && IsFlag(value)) flags[id] = value;
		}
		return flags;
	}

	inline std::int32_t ReadFlag(const std::string& a_payload, const std::string& a_key, std::int32_t a_fallback)
	{
		const auto packet = nlohmann::json::parse(a_payload, nullptr, false);
		const auto flags = packet.find("flags");
		if (flags == packet.end() || !flags->is_object()) return a_fallback;
		const auto value = flags->find(FoldId(a_key));
		return value != flags->end() && IsFlag(*value) ? value->get<std::int32_t>() : a_fallback;
	}

	inline std::string ReadInfo(const std::string& a_payload, const std::string& a_field)
	{
		const auto packet = nlohmann::json::parse(a_payload, nullptr, false);
		const auto value = packet.find(FoldId(a_field));
		return value != packet.end() && value->is_string() ? value->get<std::string>() : std::string();
	}
}
