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

	// Native menu text uses the same language preference as the overlay.
	struct FollowText
	{
		const char* title;
		std::array<const char*, 4> buttons;
		const char* unavailable;
		const char* retry;
		const char* bringCast;
		const char* wait;
		const char* findBed;
		const char* findFurniture;
	};

	inline constexpr FollowText kFollowEnglish{
		"Where should the story begin?",
		{ "Start the scene here", "Keep following", "Stop following", "Talk" },
		"The story is unavailable here.",
		"Try a different place or stop following and ask about the story again.",
		"Wait for everyone to catch up, then try again.",
		"Wait until the actors are free, then try again.",
		"Find a free bed nearby, then try again.",
		"Find nearby furniture of the required type ({}) and try again."
	};

	inline constexpr FollowText kFollowRussian{
		"Где начать историю?",
		{ "Начать сцену здесь", "Продолжить путь", "Перестать следовать", "Поговорить" },
		"Здесь нельзя начать историю.",
		"Попробуйте другое место или прекратите сопровождение и снова спросите об истории.",
		"Дождитесь остальных участников и попробуйте снова.",
		"Подождите, пока участники освободятся, и попробуйте снова.",
		"Найдите свободную кровать поблизости и попробуйте снова.",
		"Найдите поблизости свободную мебель нужного типа ({}) и попробуйте снова."
	};

	inline constexpr const FollowText& FollowStrings(std::string_view a_preference, std::string_view a_game)
	{
		return (a_preference == "ru" || (a_preference == "auto" && a_game == "russian")) ? kFollowRussian : kFollowEnglish;
	}

	inline constexpr std::string_view FollowHint(const FollowText& a_text, std::string_view a_reason)
	{
		if (a_reason == "no-bed") return a_text.findBed;
		if (a_reason.starts_with("no-") && a_reason.size() > 3) return a_text.findFurniture;
		if (a_reason == "nearby") return a_text.bringCast;
		if (a_reason == "busy" || a_reason == "pending") return a_text.wait;
		return a_text.retry;
	}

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
