#pragma once

#include <algorithm>
#include <array>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>

namespace OSV::OverlayLanguage
{
	// These indices are stored by MCM Helper and match config.json's Language menu.
	inline constexpr std::array<std::string_view, 15> kMcmCodes = {
		"auto", "en", "ru", "uk", "de", "fr", "es", "it", "pl", "pt", "cs", "tr", "ja", "zh", "ko"
	};

	inline bool IsCode(std::string_view a_code)
	{
		return a_code == "auto" || (a_code.size() == 2 && std::ranges::all_of(a_code, [](char c) { return c >= 'a' && c <= 'z'; }));
	}

	inline int McmIndex(std::string_view a_code)
	{
		const auto it = std::ranges::find(kMcmCodes, a_code);
		return it == kMcmCodes.end() ? -1 : static_cast<int>(it - kMcmCodes.begin());
	}

	inline std::string Load(const std::filesystem::path& a_path, int a_mcmIndex)
	{
		std::ifstream in(a_path);
		std::string code;
		if (std::getline(in, code) && IsCode(code) && McmIndex(code) < 0) return code;
		return std::string(kMcmCodes[std::clamp(a_mcmIndex, 0, static_cast<int>(kMcmCodes.size()) - 1)]);
	}

	// MCM Helper owns its settings INI. Keep additional codes in a separate file
	// so that writing any other MCM setting cannot discard the overlay preference.
	inline bool Save(const std::filesystem::path& a_path, std::string_view a_code)
	{
		if (!IsCode(a_code)) return false;
		std::error_code ec;
		if (McmIndex(a_code) >= 0) {
			std::filesystem::remove(a_path, ec);
			return !ec;
		}

		std::filesystem::create_directories(a_path.parent_path(), ec);
		if (ec) return false;
		auto pending = a_path;
		pending += ".tmp";
		std::ofstream out(pending, std::ios::trunc);
		out << a_code << '\n';
		out.close();
		if (out) {
			std::filesystem::rename(pending, a_path, ec);
			if (!ec) return true;
		}
		std::filesystem::remove(pending, ec);
		return false;
	}
}
