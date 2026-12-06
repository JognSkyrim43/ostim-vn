// Script packs (docs/schema.md, docs/api.md): Data/OStimVN/scripts/<pack>/pack.json + *.json, each file a map
// { "<script id>": script }. Loaded at kDataLoaded; a later pack (by folder name) wins a duplicate id.
// Also: binding a script's cast to actors, its `requires` (game state), its `setup` (OStim positions), the flags
// saved with the game (SKSE co-save) and the ModEvents mods listen to.
#include "OSV.h"
#include "IdIndex.h"
#include "RunResult.h"

#include <random>

namespace OSV::Scripts
{
	namespace
	{
		std::mutex                  g_lock;           // g_state, g_flags, g_choices, g_runSequence
		bool                        g_resolved = false;   // fallback scenes applied (ResolveLocked)
		bool                        g_canResolve = false; // a game has loaded: OStim's scenes are all known
		bool                        g_pairWaitLogged = false;
		std::map<std::string, std::int32_t> g_flags;
		std::map<std::string, std::string>  g_choices;   // script id -> its last choice "beat:index"
		RunResult::Sequence g_runSequence;
		RunResult::DroppedRuns g_droppedRuns;          // survives co-save revert, on the game thread

		constexpr std::uint32_t kUid = 'OSVN';
		constexpr std::uint32_t kFlags = 'FLAG';
		constexpr std::uint32_t kChoices = 'CHOI';
		constexpr std::uint32_t kTransforms = 'TRNS';   // Transform.cpp: actors in another form
		constexpr std::uint32_t kRunSequence = 'RUNS';
		constexpr std::uint32_t kWatchPoses = 'WTCH';
		constexpr std::uint32_t kVersion = 1;

		std::filesystem::path Root() { return GameRelative("Data/OStimVN/scripts"); }

		std::string Lower(std::string a_s)
		{
			std::ranges::transform(a_s, a_s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
			return a_s;
		}

		// "Skyrim.esm|0A2C8E" -> the form
		RE::TESForm* FormOf(const std::string& a_ref)
		{
			const auto bar = a_ref.find('|');
			if (bar == std::string::npos) return nullptr;
			const auto dh = RE::TESDataHandler::GetSingleton();
			if (!dh) return nullptr;
			try {
				const auto id = static_cast<RE::FormID>(std::stoul(a_ref.substr(bar + 1), nullptr, 16));
				return dh->LookupForm(id, a_ref.substr(0, bar));
			} catch (...) {
				return nullptr;
			}
		}

		// ">=20", "<3", "5" (==): does a_value pass?
		bool Compare(double a_value, const json& a_cond)
		{
			std::string s = a_cond.is_string() ? a_cond.get<std::string>() : a_cond.dump();
			std::erase_if(s, [](char c) { return std::isspace(static_cast<unsigned char>(c)); });
			std::string op = "==";
			for (const char* o : { ">=", "<=", "==", "!=", ">", "<" }) {
				if (s.rfind(o, 0) == 0) {
					op = o;
					s = s.substr(std::strlen(o));
					break;
				}
			}
			double v = 0;
			try { v = std::stod(s); } catch (...) { return false; }
			if (op == ">=") return a_value >= v;
			if (op == "<=") return a_value <= v;
			if (op == ">") return a_value > v;
			if (op == "<") return a_value < v;
			if (op == "!=") return a_value != v;
			return a_value == v;
		}

		// RelationshipRank as Papyrus counts it: Lover 4 ... Acquaintance 0 ... Archnemesis -4
		int RankOf(RE::Actor* a_a, RE::Actor* a_b)
		{
			const auto n1 = a_a ? a_a->GetActorBase() : nullptr;
			const auto n2 = a_b ? a_b->GetActorBase() : nullptr;
			if (!n1 || !n2) return 0;
			const auto rel = RE::BGSRelationship::GetRelationship(n1, n2);
			if (!rel) return 0;
			return 4 - static_cast<int>(rel->level.underlying());
		}

		bool IsFollower(RE::Actor* a_actor)
		{
			if (!a_actor) return false;
			if (a_actor->IsPlayerTeammate()) return true;
			const auto faction = RE::TESForm::LookupByID<RE::TESFaction>(0x0005C84E);   // CurrentFollowerFaction
			return faction && a_actor->GetFactionRank(faction, false) >= 0;
		}

		int ItemCount(RE::TESBoundObject* a_item)
		{
			const auto pc = RE::PlayerCharacter::GetSingleton();
			if (!pc || !a_item) return 0;
			const auto counts = pc->GetInventoryCounts([a_item](RE::TESBoundObject& o) { return &o == a_item; });
			const auto it = counts.find(a_item);
			return it == counts.end() ? 0 : it->second;
		}

		// character ids compare in any letter case (the checker's 6-hex rule): "Skyrim.esm|0a2c8e" is "Skyrim.esm|0A2C8E"
		bool SameIdNoCase(const std::string& a_a, const std::string& a_b) { return a_a.size() == a_b.size() && Lower(a_a) == Lower(a_b); }

		RE::Actor* NearbyById(const std::string& a_id, float a_radius)
		{
			const auto pc = RE::PlayerCharacter::GetSingleton();
			const auto pl = RE::ProcessLists::GetSingleton();
			if (!pc || !pl) return nullptr;
			if (FoldId(a_id) == "player") return pc;
			for (auto& h : pl->highActorHandles) {
				const auto a = h.get().get();
				if (a && !a->IsDead() && SameIdNoCase(Characters::IdOf(a), a_id) && a->GetPosition().GetDistance(pc->GetPosition()) <= a_radius) return a;
			}
			return nullptr;
		}

		void Save(SKSE::SerializationInterface* a_intfc)
		{
			Transform::Save(a_intfc, kTransforms, kVersion);
			Scene::SaveWatchPoses(a_intfc, kWatchPoses);
			std::scoped_lock l(g_lock);
			const auto lastRun = g_runSequence.Last();
			a_intfc->WriteRecord(kRunSequence, kVersion, &lastRun, sizeof(lastRun));
			auto write = [a_intfc](const std::string& s) {
				const auto n = static_cast<std::uint32_t>(s.size());
				a_intfc->WriteRecordData(&n, sizeof(n));
				a_intfc->WriteRecordData(s.data(), n);
			};
			if (a_intfc->OpenRecord(kFlags, kVersion)) {
				const auto n = static_cast<std::uint32_t>(g_flags.size());
				a_intfc->WriteRecordData(&n, sizeof(n));
				for (const auto& [k, v] : g_flags) {
					write(k);
					a_intfc->WriteRecordData(&v, sizeof(v));
				}
			}
			if (a_intfc->OpenRecord(kChoices, kVersion)) {
				const auto n = static_cast<std::uint32_t>(g_choices.size());
				a_intfc->WriteRecordData(&n, sizeof(n));
				for (const auto& [k, v] : g_choices) {
					write(k);
					write(v);
				}
			}
		}

		std::string SavedStoryId(const std::string& a_id);   // g_lock is held by the co-save loader

		void Load(SKSE::SerializationInterface* a_intfc)
		{
			std::scoped_lock l(g_lock);
			g_flags.clear();
			g_choices.clear();
			auto read = [a_intfc](std::string& s) {
				std::uint32_t n = 0;
				if (a_intfc->ReadRecordData(&n, sizeof(n)) != sizeof(n) || n > 4096) return false;
				s.resize(n);
				return n == 0 || a_intfc->ReadRecordData(s.data(), n) == n;
			};
			std::uint32_t type = 0, version = 0, length = 0;
			Transform::Revert();
			Scene::RevertWatchPoses();
			while (a_intfc->GetNextRecordInfo(type, version, length)) {
				if (type == kWatchPoses) {
					Scene::LoadWatchPoses(a_intfc, version, length);
					continue;
				}
				if (type == kRunSequence) {
					std::uint64_t lastRun = 0;
					if (version == kVersion && length == sizeof(lastRun) &&
						a_intfc->ReadRecordData(&lastRun, sizeof(lastRun)) == sizeof(lastRun))
						g_runSequence.Restore(lastRun);
					continue;
				}
				if (type == kTransforms) {
					Transform::Load(a_intfc);
					continue;
				}
				if (type != kFlags && type != kChoices) continue;   // a newer record this build doesn't know
				std::uint32_t n = 0;
				if (a_intfc->ReadRecordData(&n, sizeof(n)) != sizeof(n)) continue;
				for (std::uint32_t i = 0; i < n; ++i) {
					std::string k, v;
					std::int32_t iv = 0;
					if (!read(k)) break;
					if (type == kFlags) {
						if (a_intfc->ReadRecordData(&iv, sizeof(iv)) != sizeof(iv)) break;
						// Legacy saves can have several spellings. Prefer an already folded key, then the first saved value.
						const auto key = FoldId(k);
						if (k == key) g_flags[key] = iv;
						else g_flags.try_emplace(key, iv);
					} else if (type == kChoices) {
						if (!read(v)) break;
						const auto story = SavedStoryId(k);
						if (k == story) g_choices[story] = v;
						else g_choices.try_emplace(story, v);
					}
				}
			}
			logger::info("save loaded: {} flags, {} last choices", g_flags.size(), g_choices.size());
		}

		void Revert(SKSE::SerializationInterface*)
		{
			Transform::Revert();
			Scene::RevertWatchPoses();
			std::scoped_lock l(g_lock);
			g_flags.clear();
			g_choices.clear();
		}
	}

	namespace
	{
		// One OStim slot of a `pairing` (docs/versions.md sections 2 and 3): the actor type (lower case, "npc" for people)
		// and the sex, 'M', 'F' or '*' (any).
		struct Slot
		{
			std::string type = "npc";
			char        sex = '*';
			// a scene slot: "dom" when it is a dominant slot (tagged "dominant" in the scene file, else slot 1: OStim
			// sorts dominant actors first); setup.dominant's actors are seated there. Unused on pairing slots.
			std::string role;
		};
		using Slots = std::vector<Slot>;

		// A loaded set of packs: the scripts (versions with their inherited fields filled in), the stories (main id ->
		// its scripts, main first, then file order), version -> main, and the scripts that are off (id -> reason key).
		// nlohmann::json keeps object keys sorted, so the file order of beats and cast roles is kept apart (from the
		// ordered parse): "the first beat" and the cast's binding order are the file's, as in the Studio.
		struct Loaded
		{
			json                                            all = json::object();
			IdIndex                                         ids;
			std::map<std::string, IdIndex>                  beatIds;
			std::map<std::string, std::vector<std::string>> groups;
			std::map<std::string, std::string>              versionOf;
			std::map<std::string, std::string>              off;
			std::map<std::string, std::vector<std::string>> beatOrder;   // script -> its beat ids in file order
			std::map<std::string, std::vector<std::string>> castOrder;   // script -> its cast roles in file order (a version without a cast: its main's)
			std::map<std::string, std::string>              soloFallbacks;   // unavailable creature version -> solo version
			bool                                            pairsChecked = false;   // the scene-file pass ran (PairLocked)
			std::map<std::string, std::string>              firstScene;   // script -> the resolved opening used for seating and starting
			std::map<std::string, Slots>                    firstSlots;   // script -> that scene's slots (type, sex, dom)
			std::map<std::string, std::vector<bool>>        domSlots;     // script -> its first scene's dominant slots
			std::vector<std::string>                        newerApi;     // packs left out: pack.json "api" > kApiVersion
			std::set<std::string>                          newerApiScripts;   // ids in those packs, for ScriptStatus
			std::map<std::string, json>                     animationRequirements;  // story pack folder -> its manifest's requires
			json                                            portraitStories = json::object();  // portrait pack id -> first linking story pack's name
		};
		std::shared_ptr<const Loaded> g_state = std::make_shared<const Loaded>();

		std::string StoryOf(const Loaded& a_st, const std::string& a_id)
		{
			const auto id = a_st.ids.Resolve(a_id);
			const auto it = a_st.versionOf.find(id);
			return it == a_st.versionOf.end() ? id : it->second;
		}

		std::string SavedStoryId(const std::string& a_id) { return StoryOf(*g_state, a_id); }
		std::atomic<std::int64_t>     g_testUntil{ 0 };   // steady-clock ms: OSVCall may start `trigger: test` scripts until then

		std::mutex                  g_pickLock;
		std::map<std::string, Pick> g_lastPicks;   // version -> the last Choose for a new thread that picked it (OrderActors)

		constexpr const char* kInherited[] = { "title", "trigger", "priority", "cast", "requires", "setup", "sets", "watch" };

		// a string field, "" when missing or not a string
		std::string StrOf(const json& a_j, const char* a_key)
		{
			if (!a_j.is_object()) return {};
			const auto it = a_j.find(a_key);
			return it != a_j.end() && it->is_string() ? it->get<std::string>() : std::string();
		}
		double NumOf(const json& a_j, const char* a_key, double a_default)
		{
			if (!a_j.is_object()) return a_default;
			const auto it = a_j.find(a_key);
			return it != a_j.end() && it->is_number() ? it->get<double>() : a_default;
		}

		// `pairing`: a string of M / F / * letters (npc slots), or a list of { type, sex }: type defaults to "npc"; sex
		// defaults to "*" for creature slots and is required for npc slots. 1 to 8 slots. "" or the error
		std::string ParsePairing(const json& a_p, Slots& a_out)
		{
			a_out.clear();
			if (a_p.is_string()) {
				const auto s = a_p.get<std::string>();
				if (s.empty() || s.size() > 8 || !std::ranges::all_of(s, [](char c) { return c == 'M' || c == 'F' || c == '*'; }))
					return "is not 1 to 8 M, F and * letters (\"MF\", \"FF\", \"F*\")";
				for (const char c : s) a_out.push_back({ "npc", c });
				return {};
			}
			if (!a_p.is_array()) return "is neither letters (\"MF\") nor a list of slots ([{\"sex\":\"F\"},{\"type\":\"troll\"}])";
			if (a_p.empty() || a_p.size() > 8) return "needs 1 to 8 slots";
			for (std::size_t i = 0; i < a_p.size(); ++i) {
				const auto& e = a_p[i];
				const auto  at = "slot " + std::to_string(i + 1) + " ";
				if (!e.is_object()) return at + "is not an object";
				Slot slot;
				if (e.contains("type")) {
					if (!e["type"].is_string() || e["type"].get<std::string>().empty()) return at + "type is not a non-empty string";
					slot.type = Lower(e["type"].get<std::string>());
				}
				if (e.contains("sex")) {
					const auto sex = e["sex"].is_string() ? e["sex"].get<std::string>() : std::string();
					if (sex != "M" && sex != "F" && sex != "*") return at + "sex is not \"M\", \"F\" or \"*\"";
					slot.sex = sex[0];
				} else if (slot.type == "npc") {
					return at + "is a person (npc) slot without a sex (\"M\", \"F\" or \"*\")";
				}
				a_out.push_back(std::move(slot));
			}
			return {};
		}

		// the script's pairing slots; empty when it has none (or an invalid one: that script is off anyway)
		Slots PairingOf(const json& a_sc)
		{
			Slots out;
			if (!a_sc.is_object() || !a_sc.contains("pairing") || !ParsePairing(a_sc["pairing"], out).empty()) out.clear();
			return out;
		}

		json PairingJson(const Slots& a_slots)
		{
			json out = json::array();
			for (const auto& s : a_slots) out.push_back({ { "type", s.type }, { "sex", std::string(1, s.sex) } });
			return out;
		}

		// a pairing slot takes a scene slot when the types are equal and the sexes don't clash
		bool SlotsFit(const Slots& a_pairing, const Slots& a_scene)
		{
			if (a_pairing.size() != a_scene.size()) return false;
			for (std::size_t i = 0; i < a_scene.size(); ++i)
				if (a_scene[i].type != a_pairing[i].type || !(a_pairing[i].sex == '*' || a_scene[i].sex == '*' || a_pairing[i].sex == a_scene[i].sex)) return false;
			return true;
		}

		bool SameSlots(const Slots& a_a, const Slots& a_b)
		{
			return a_a.size() == a_b.size() && std::ranges::equal(a_a, a_b, [](const Slot& x, const Slot& y) { return x.type == y.type && x.sex == y.sex; });
		}

		// A pairing says who is in the story, in any order; OStim fills a scene's slots in order and keeps each actor in its
		// slot. So the pairing is seated in the order of the story's first scene. Of the orders that fit it, the one that
		// fits every beat (a_beats: each beat's scenes' slots; a beat fits when all of them do), else the most beats; a tie
		// keeps the pairing's own order, then the first permutation (CheckCore.seatSlots). Empty when no order fits.
		Slots Seat(const Slots& a_pairing, const Slots& a_scene, const std::vector<std::vector<const Slots*>>& a_beats)
		{
			if (a_pairing.size() != a_scene.size() || a_pairing.empty()) return {};
			std::vector<std::size_t> idx(a_pairing.size());
			std::iota(idx.begin(), idx.end(), std::size_t{ 0 });
			Slots     best;
			long long bestN = -1;
			do {
				Slots q;
				for (const auto i : idx) q.push_back(a_pairing[i]);
				if (!SlotsFit(q, a_scene)) continue;
				const auto n = std::ranges::count_if(a_beats, [&](const std::vector<const Slots*>& b) { return std::ranges::all_of(b, [&](const Slots* s) { return SlotsFit(q, *s); }); });
				if (n > bestN) {
					best = std::move(q);
					bestN = n;
				}
				if (bestN == static_cast<long long>(a_beats.size())) break;
			} while (a_pairing.size() <= 8 && std::next_permutation(idx.begin(), idx.end()));
			return best;
		}

		// for logs and the duplicate check: "MF" when every slot is npc, else "F, troll" (a creature slot's sex only when set)
		std::string SlotsText(const Slots& a_slots)
		{
			const bool people = std::ranges::all_of(a_slots, [](const Slot& s) { return s.type == "npc"; });
			std::string out;
			for (const auto& s : a_slots) {
				if (people) {
					out += s.sex;
					continue;
				}
				if (!out.empty()) out += ", ";
				out += s.type == "npc" ? std::string(1, s.sex) : (s.sex == '*' ? s.type : s.type + " " + s.sex);
			}
			return out;
		}

		// a pairing whatever its order (who is in it): the duplicate-pairing check ("MF" and "FM" are the same people)
		std::string WhoText(Slots a_slots)
		{
			std::ranges::sort(a_slots, [](const Slot& a, const Slot& b) { return a.type != b.type ? a.type < b.type : a.sex < b.sex; });
			return SlotsText(a_slots);
		}

		std::string BadRequirements(const json& rq)
		{
			const auto strList = [](const json& j) { return j.is_array() && std::ranges::all_of(j, [](const json& x) { return x.is_string(); }); };
			const auto cmp = [](const json& j) { return j.is_string() || j.is_number(); };
			const auto objOf = [](const json& j, const auto& ok) { return j.is_object() && std::ranges::all_of(j.items(), [&](const auto& kv) { return ok(kv.value()); }); };
			if (!rq.is_object()) return "requires is not an object";
			for (const auto k : { "quest", "global", "rank", "flags" })
				if (rq.contains(k) && !objOf(rq[k], cmp)) return std::string("requires.") + k + " is not an object of comparisons";
			if (rq.contains("item") && !objOf(rq["item"], [](const json& j) { return j.is_number_integer(); })) return "requires.item is not an object of whole numbers";
			if (rq.contains("nearby") && !objOf(rq["nearby"], [](const json& j) { return j.is_number() || j.is_null(); })) return "requires.nearby is not an object of distances";
			if (rq.contains("follower") && !(rq["follower"].is_string() || strList(rq["follower"]))) return "requires.follower is not a role or a list of roles";
			if (rq.contains("hour") && !(rq["hour"].is_array() && rq["hour"].size() == 2 && rq["hour"][0].is_number() && rq["hour"][1].is_number())) return "requires.hour is not [from, to]";
			for (const auto k : { "condition", "furniture" })
				if (rq.contains(k) && !rq[k].is_string()) return std::string("requires.") + k + " is not a string";
			if (rq.contains("where") && !rq["where"].is_object()) return "requires.where is not an object";
			return {};
		}

		// The types the DLL reads, checked once at load: a wrong type would throw (nlohmann) where the script is read. ""
		// or what is wrong.
		std::string BadType(const json& a_sc)
		{
			const auto strList = [](const json& j) { return j.is_array() && std::ranges::all_of(j, [](const json& x) { return x.is_string(); }); };
			if (a_sc.contains("start") && !a_sc["start"].is_string()) return "start is not a beat id (a string)";
			if (a_sc.contains("title") && !(a_sc["title"].is_string() || a_sc["title"].is_object())) return "title is not a text";
			if (!a_sc.contains("beats") || !a_sc["beats"].is_object()) return "beats is not an object { beat id: beat }";
			for (const auto& [b, beat] : a_sc["beats"].items()) {
				const auto at = "beat " + b + ": ";
				if (!beat.is_object()) return at + "is not an object";
				if (beat.contains("scene") && !beat["scene"].is_string()) return at + "scene is not a scene id";
				if (beat.contains("fallback") && !(beat["fallback"].is_string() || strList(beat["fallback"]))) return at + "fallback is not a scene id or a list of them";
				if (beat.contains("next")) {
					const auto& next = beat["next"];
					if (!next.is_string() && !(next.is_array() && !next.empty() && std::ranges::all_of(next, [](const json& n) {
						return n.is_object() && n.contains("beat") && n["beat"].is_string();
					}))) return at + "next is not a beat id or a list of { beat, requires? }";
				}
				if (beat.contains("speed") && !beat["speed"].is_number()) return at + "speed is not a number";
				if (beat.contains("choices") && !(beat["choices"].is_array() && std::ranges::all_of(beat["choices"], [](const json& c) { return c.is_object() && (!c.contains("next") || c["next"].is_string()); })))
					return at + "choices is not a list of { text, next }";
				if (beat.contains("say") && !beat["say"].is_array()) return at + "say is not a list of lines";
				for (const auto key : { "say", "choices", "next" }) {
					if (!beat.contains(key) || !beat[key].is_array()) continue;
					for (const auto& entry : beat[key]) {
						if (!entry.contains("requires")) continue;
						const auto& rq = entry["requires"];
						if (auto why = BadRequirements(rq); !why.empty()) return at + key + ": " + why;
						if (rq.contains("furniture")) return at + key + ": requires.furniture only applies to story starts";
					}
				}
				if (beat.contains("sets") && !beat["sets"].is_object()) return at + "sets is not an object";
				if (beat.contains("then")) {
					// a story's end that leads on (Scene.cpp Chain): { story, furniture?, ref?, radius?, fallback? }
					const auto& t = beat["then"];
					if (!t.is_object() || !t.contains("story") || !t["story"].is_string()) return at + "then is not { story, furniture, ... }";
					for (const char* k : { "furniture", "ref", "fallback" })
						if (t.contains(k) && !t[k].is_string()) return at + "then." + k + " is not a string";
					if (t.contains("radius") && !t["radius"].is_number()) return at + "then.radius is not a number";
					if (t.contains("join") && !t["join"].is_boolean()) return at + "then.join is not true / false";
				}
				if (beat.contains("leave") && !beat["leave"].is_boolean()) return at + "leave is not true / false";
			}
			if (a_sc.contains("priority") && !a_sc["priority"].is_number()) return "priority is not a number";
			if (a_sc.contains("trigger") && !(a_sc["trigger"].is_string() || strList(a_sc["trigger"]))) return "trigger is not a string or a list of strings";
			if (a_sc.contains("sets") && !a_sc["sets"].is_object()) return "sets is not an object";
			if (a_sc.contains("watch") && !a_sc["watch"].is_boolean()) return "watch is not true / false";
			if (a_sc.contains("cast")) {
				if (!a_sc["cast"].is_object()) return "cast is not an object { role: { id, optional } }";
				for (const auto& [r, c] : a_sc["cast"].items()) {
					if (!c.is_object()) return "cast." + r + " is not an object";
					if (c.contains("id") && !c["id"].is_string()) return "cast." + r + ".id is not a string";
					if (c.contains("optional") && !c["optional"].is_boolean()) return "cast." + r + ".optional is not true / false";
				}
			}
			if (a_sc.contains("requires")) if (auto why = BadRequirements(a_sc["requires"]); !why.empty()) return why;
			if (a_sc.contains("setup")) {
				const auto& su = a_sc["setup"];
				if (!su.is_object()) return "setup is not an object";
				for (const auto k : { "positions", "dominant" })
					if (su.contains(k) && !strList(su[k])) return std::string("setup.") + k + " is not a list of roles";
				for (const auto k : { "undress", "auto", "postDialogue" })
					if (su.contains(k) && !su[k].is_boolean()) return std::string("setup.") + k + " is not true / false";
				if (su.contains("duration") && !su["duration"].is_number()) return "setup.duration is not a number (minutes)";
				if (su.contains("furniture")) {
					const auto& f = su["furniture"];
					if (!(f.is_boolean() || f.is_string() || f.is_null() || f.is_object())) return "setup.furniture is not false or { type, radius, required }";
					if (f.is_object() && ((f.contains("type") && !f["type"].is_string()) || (f.contains("radius") && !f["radius"].is_number()) ||
											 (f.contains("required") && !f["required"].is_boolean())))
						return "setup.furniture: type is a string, radius a number, required true / false";
				}
			}
			return {};
		}
	}

	void Load()
	{
		auto st = std::make_shared<Loaded>();
		auto& all = st->all;
		std::map<std::string, std::size_t> order;   // file order of every script id (packs by folder name, files by name)
		std::size_t n = 0;
		std::error_code ec;
		std::vector<std::filesystem::path> packs;
		if (std::filesystem::is_directory(Root(), ec)) {
			for (const auto& d : std::filesystem::directory_iterator(Root(), ec))
				if (d.is_directory(ec) && std::filesystem::exists(d.path() / "pack.json", ec)) packs.push_back(d.path());
		}
		std::ranges::sort(packs);
		std::size_t files = 0;
		for (const auto& p : packs) {
			const auto pack = p.filename().string();
			// pack.json "language": the main language the pack's texts are written in (a plain string text is in it); the
			// page falls back to it for a language a text has no translation in. Missing: English
			std::string language = "en";
			std::string portraitStory = pack;
			json portraitPacks = json::array();
			bool newerApi = false;
			// pack.json "api": the lowest API version the pack needs (missing = 1). A newer one: the pack is left out
			try {
				std::ifstream in(p / "pack.json", std::ios::binary);
				const auto    meta = json::parse(in);
				if (const auto l = StrOf(meta, "language"); l.size() == 2 && std::ranges::all_of(l, [](char c) { return c >= 'a' && c <= 'z'; }))
					language = l;
				else if (meta.is_object() && meta.contains("language"))
					logger::warn("scripts: pack {}: pack.json \"language\" {} is not a two-letter code; English is used", pack, meta["language"].dump());
				if (meta.is_object() && meta.contains("api")) {
					const auto& api = meta["api"];
					if (!api.is_number_integer() || api.get<std::int64_t>() < 1)
						logger::warn("scripts: pack {}: pack.json \"api\" {} is not a whole number >= 1; ignored", pack, api.dump());
					else if (api.get<std::int64_t>() > kApiVersion) {
						logger::warn("scripts: pack {} needs API {}, this OStim VN has API {}: the pack is left out (update OStim VN)", pack,
							api.get<std::int64_t>(), kApiVersion);
						st->newerApi.push_back(pack);
						newerApi = true;
					}
				}
				if (!newerApi) {
					if (const auto name = StrOf(meta, "name"); !name.empty()) portraitStory = name;
					if (const auto r = meta.find("requires"); r != meta.end() && r->is_array()) st->animationRequirements[pack] = *r;
					if (const auto ids = meta.find("portraits"); ids != meta.end() && ids->is_array()) {
						for (const auto& id : *ids) {
							if (!id.is_string()) continue;
							const auto& name = id.get_ref<const std::string&>();
							if (name.empty() || name.size() > 64 || name.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789_-") != std::string::npos) continue;
							portraitPacks.push_back(name);
							if (!st->portraitStories.contains(name)) st->portraitStories[name] = portraitStory;
						}
					}
				}
			} catch (const std::exception& e) {
				logger::warn("scripts: pack {}: pack.json does not load ({}); the pack loads anyway", pack, e.what());
			}
			std::vector<std::filesystem::path> list;
			for (const auto& f : std::filesystem::directory_iterator(p, ec))
				// quests.json is the pack's quests (Quests.cpp), not scripts
				if (f.is_regular_file(ec) && f.path().extension() == ".json" && f.path().filename() != "pack.json" && f.path().filename() != "quests.json") list.push_back(f.path());
			std::ranges::sort(list);
			for (const auto& f : list) {
				try {
					std::ifstream in(f, std::ios::binary);
					const auto    data = nlohmann::ordered_json::parse(in);   // file order: a story's versions, beats and cast come in it
					for (auto& [id, sc] : data.items()) {
						if (!sc.is_object()) continue;
						if (newerApi) {
							st->newerApiScripts.insert(FoldId(id));
							continue;
						}
						if (all.contains(id)) logger::warn("scripts: '{}' in pack {} replaces the one in pack {}", id, pack, all[id].value("pack", "?"));
						if (const auto first = st->ids.Add(id); !first.empty())
							logger::warn("scripts: ids '{}' and '{}' differ only by case; non-exact spelling resolves to '{}'", first, id, first);
						auto copy = json::parse(sc.dump());
						copy["pack"] = pack;
						copy["language"] = language;
						copy["portraitPacks"] = portraitPacks;
						copy["portraitStory"] = portraitStory;
						all[id] = std::move(copy);
						order[id] = n++;
						auto& beats = st->beatOrder[id];
						beats.clear();
						auto& beatIds = st->beatIds[id];
						beatIds = {};
						if (sc.contains("beats") && sc["beats"].is_object()) {
							for (auto& [b, v] : sc["beats"].items()) {
								beats.push_back(b);
								if (const auto first = beatIds.Add(b); !first.empty())
									logger::warn("script '{}': beat ids '{}' and '{}' differ only by case; non-exact spelling resolves to '{}'", id, first, b, first);
							}
						}
						auto& cast = st->castOrder[id];
						cast.clear();
						if (sc.contains("cast") && sc["cast"].is_object())
							for (auto& [r, v] : sc["cast"].items()) cast.push_back(r);
					}
					if (!newerApi) ++files;
				} catch (const std::exception& e) {
					logger::error("scripts: {} does not load: {}", f.string(), e.what());
				}
			}
		}

		// pairing versions (docs/versions.md): a version names its story's main script and inherits its fields
		std::vector<std::string> versions;
		for (auto& [id, sc] : all.items()) {
			Slots tmp;
			if (const auto err = sc.contains("pairing") ? ParsePairing(sc["pairing"], tmp) : std::string(); !err.empty()) {
				logger::error("scripts: '{}' (pack {}): pairing {} {}: the script is off", id, StrOf(sc, "pack"), sc["pairing"].dump(), err);
				st->off[id] = "invalid";
			}
			if (!sc.contains("versionOf")) continue;
			const auto ref = StrOf(sc, "versionOf");
			const auto main = st->ids.Resolve(ref);
			std::string bad;
			if (main.empty() || !all.contains(main)) bad = "names no script";
			else if (main == id) bad = "names itself";
			else if (all[main].contains("versionOf")) bad = "names a version, not a main script";
			else if (StrOf(all[main], "pack") != StrOf(sc, "pack")) bad = "names a script of another pack";
			if (!bad.empty()) {
				logger::error("scripts: '{}' (pack {}): versionOf '{}' {}: the version is off", id, StrOf(sc, "pack"), ref, bad);
				st->off[id] = "invalid";
				continue;
			}
			if (!sc.contains("cast")) st->castOrder[id] = st->castOrder[main];
			for (const auto k : kInherited)
				if (!sc.contains(k) && all[main].contains(k)) sc[k] = all[main][k];
			sc["versionOf"] = main;
			st->versionOf[id] = main;
			versions.push_back(id);
		}
		// the types the DLL reads: a wrong one turns the script off here, not into an exception mid-scene
		for (auto& [id, sc] : all.items()) {
			if (st->off.contains(id)) continue;
			if (const auto why = BadType(sc); !why.empty()) {
				logger::error("scripts: '{}' (pack {}): {}: the script is off", id, StrOf(sc, "pack"), why);
				st->off[id] = "invalid";
			}
		}
		for (auto& [id, sc] : all.items())
			if (!sc.contains("versionOf")) st->groups[id] = { id };
		std::ranges::sort(versions, [&](const std::string& a, const std::string& b) { return order[a] < order[b]; });
		for (const auto& v : versions) st->groups[st->versionOf[v]].push_back(v);
		for (const auto& [main, list] : st->groups) {
			std::map<std::string, std::string> seen;
			for (const auto& v : list) {
				const auto p = PairingOf(all[v]);
				if (p.empty()) continue;
				const auto key = WhoText(p);   // in any order: "MF" and "FM" are the same people
				if (seen.contains(key)) logger::warn("scripts: story '{}': '{}' and '{}' have the same pairing {} (in any order); the first one always wins", main, seen[key], v, SlotsText(p));
				else seen[key] = v;
			}
		}
		logger::info("scripts: {} scripts ({} stories, {} versions) from {} files in {} packs (API {}{})", all.size(), st->groups.size(), versions.size(), files,
			packs.size() - st->newerApi.size(), kApiVersion, st->newerApi.empty() ? std::string() : ", " + std::to_string(st->newerApi.size()) + " left out: need a newer API");
		{
			std::scoped_lock l(g_lock);
			g_state = std::move(st);
			g_resolved = false;
			g_pairWaitLogged = false;
			std::scoped_lock pl(g_pickLock);
			g_lastPicks.clear();
		}
		Quests::Load();   // after the scripts: a start names a story; the packs left out (newer API) stay out
	}

	namespace
	{
		// a script's beat ids in file order (the ordered parse); the sorted keys for a script without that record
		std::vector<std::string> BeatIds(const Loaded& a_st, const std::string& a_id, const json& a_sc)
		{
			if (const auto it = a_st.beatOrder.find(a_id); it != a_st.beatOrder.end() && !it->second.empty()) return it->second;
			std::vector<std::string> out;
			if (a_sc.is_object() && a_sc.contains("beats") && a_sc["beats"].is_object())
				for (const auto& [b, v] : a_sc["beats"].items()) out.push_back(b);
			return out;
		}

		// a script's cast roles in file order
		std::vector<std::string> CastIds(const Loaded& a_st, const std::string& a_id, const json& a_sc)
		{
			std::vector<std::string> out;
			const auto it = a_st.castOrder.find(a_id);
			if (a_sc.is_object() && a_sc.contains("cast") && a_sc["cast"].is_object()) {
				if (it != a_st.castOrder.end())
					for (const auto& r : it->second)
						if (a_sc["cast"].contains(r)) out.push_back(r);
				for (const auto& [r, v] : a_sc["cast"].items())
					if (std::ranges::find(out, r) == out.end()) out.push_back(r);
			}
			return out;
		}

		std::string AnimationPack(const std::string& a_scene, const json& a_requirements)
		{
			const auto id = Lower(a_scene);
			std::string name;
			std::size_t longest = 0;
			for (const auto& req : a_requirements) {
				const auto candidate = StrOf(req, "name");
				if (candidate.empty() || !req.contains("detect") || !req["detect"].is_object() || !req["detect"].contains("scene")) continue;
				const auto& prefixes = req["detect"]["scene"];
				const auto match = [&](const json& a_prefix) {
					if (!a_prefix.is_string()) return;
					const auto& p = a_prefix.get_ref<const std::string&>();
					if (p.size() > longest && id.starts_with(Lower(p))) {
						longest = p.size();
						name = candidate;
					}
				};
				if (prefixes.is_array()) for (const auto& prefix : prefixes) match(prefix);
				else match(prefixes);
			}
			if (!name.empty()) return name;
			constexpr std::pair<std::string_view, std::string_view> packs[] = {
				{ "oare_", "Open Animations RE" }, { "mlc", "Lovemaking Compendium" }, { "bdg_", "Bloo's BDG" },
				{ "billyychair", "Billyy Chair and Bench Pack" }, { "billyytable", "Billyy Table Pack" },
				{ "billyywall", "Billyy Wall Pack" }, { "billyy", "Billyy's animations" },
				{ "oa3pp_", "Open Animations 3P Plus" }, { "mnbv", "Night-blooming Violets" },
				{ "ocr_", "OStim Community Resource" }, { "ocr", "OCreatures" }, { "anubs", "Anub's animations" },
				{ "leito", "Leito's animations" }, { "nibbles", "Nibbles' animations" }, { "ostim", "OStim Standalone" }
			};
			for (const auto& [prefix, pack] : packs)
				if (id.starts_with(prefix)) return std::string(pack);
			return "scene " + a_scene;
		}

		// Resolve scene IDs once OStim's registry is ready. A missing beat with no installed fallback behaves
		// like a beat with no scene. For new threads, PairLocked selects an opening from the resolved beats.
		void PairLocked();

		void ResolveLocked()
		{
			if (g_resolved) return PairLocked();
			if (!g_canResolve || !Scene::Available()) return;
			g_resolved = true;
			auto st = std::make_shared<Loaded>(*g_state);
			auto& all = st->all;
			std::size_t swapped = 0, kept = 0, respelled = 0;
			const auto spell = [&](json& a_v) {
				if (!a_v.is_string()) return;
				const auto s = Scene::SceneSpelling(a_v.get<std::string>());
				if (!s.empty() && s != a_v.get<std::string>()) {
					a_v = s;
					++respelled;
				}
			};
			for (auto& [id, sc] : all.items()) {
				if (!sc.is_object() || !sc.contains("beats") || !sc["beats"].is_object()) continue;
				if (st->off.contains(id)) continue;
				const auto pack = StrOf(sc, "pack");
				const auto req = st->animationRequirements.find(pack);
				const json empty;
				const auto& requirements = req == st->animationRequirements.end() ? empty : req->second;
				std::set<std::string> missing;
				sc.erase("missingAnimationPacks");
				for (auto& [b, beat] : sc["beats"].items()) {
					if (!beat.is_object()) continue;
					beat.erase("sceneMissing");
					if (beat.contains("scene")) spell(beat["scene"]);
					if (beat.contains("fallback") && beat["fallback"].is_array())
						for (auto& f : beat["fallback"]) spell(f);
					else if (beat.contains("fallback")) spell(beat["fallback"]);
					const auto scene = StrOf(beat, "scene");
					if (scene.empty() || Scene::SceneExists(scene)) continue;
					const auto source = AnimationPack(scene, requirements);
					missing.insert(source);
					beat["sceneMissing"] = scene;
					std::vector<std::string> alts;
					if (beat.contains("fallback") && beat["fallback"].is_string()) alts.push_back(beat["fallback"].get<std::string>());
					else if (beat.contains("fallback") && beat["fallback"].is_array())
						for (const auto& f : beat["fallback"]) if (f.is_string()) alts.push_back(f.get<std::string>());
					const auto it = std::find_if(alts.begin(), alts.end(), [](const std::string& s) { return Scene::SceneExists(s); });
					if (it != alts.end()) {
						logger::warn("script {} (pack {}): beat {}: scene {} ({}) is unavailable, using fallback {}", id, pack, b, scene, source, *it);
						beat["scene"] = *it;
						++swapped;
					} else {
						logger::warn("script {} (pack {}): beat {}: scene {} ({}) is unavailable, keeping the current scene", id, pack, b, scene, source);
						beat.erase("scene");
						++kept;
					}
				}
				if (!missing.empty()) sc["missingAnimationPacks"] = missing;
			}
			for (auto& [id, sc] : all.items()) {
				const auto solo = st->ids.Resolve(StrOf(sc, "soloFallback"));
				const auto p = PairingOf(sc);
				const auto v = st->versionOf.find(solo);
				const auto main = st->versionOf.find(id);
				if (solo.empty() || v == st->versionOf.end() || v->second != (main == st->versionOf.end() ? id : main->second) ||
					p.size() != 2 || std::ranges::count_if(p, [](const Slot& x) { return x.type == "npc"; }) != 1 ||
					!sc.contains("missingAnimationPacks") || st->off.contains(id) || st->off.contains(solo)) continue;
				const auto target = PairingOf(all[solo]);
				if (target.size() != 1 || target.front().type != "npc" ||
					std::ranges::any_of(sc["beats"], [](const json& b) {
						return !StrOf(b, "scene").empty() || !StrOf(b, "sequence").empty();
					})) continue;
				st->soloFallbacks[id] = solo;
				auto names = all[solo].value("missingAnimationPacks", std::set<std::string>{});
				for (const auto& name : sc["missingAnimationPacks"]) names.insert(name.get<std::string>());
				all[solo]["missingAnimationPacks"] = names;
			}
			if (swapped || kept) logger::warn("scripts: {} beats use a fallback scene, {} keep the current scene", swapped, kept);
			if (respelled) logger::warn("scripts: {} scene ids were written in another letter case than OStim's: now OStim's", respelled);
			g_state = std::move(st);
			PairLocked();
		}

		// Once OStim's scene files are read (Scenes::Preload, a background thread; never on the game thread): every story's
		// opening scene (its resolved start beat's scene, else a stable scene in file order) and its
		// slots and dominant slots (the actor order at a start uses them), and the versions with a `pairing`: seated in
		// that scene's slot order (Seat), then every beat's scene and fallback must have that many actors and take that
		// sex in each slot (the scene files' intendedSex, read the way OStim reads it: "male" / "female", any case,
		// anything else takes any sex). A version that doesn't is off ("scenes"). Until the files are read, versions with
		// a pairing are "pending"; CheckPairings runs this when they are in.
		void PairLocked()
		{
			if (!g_resolved || g_state->pairsChecked) return;
			if (!Scenes::Ready()) {
				if (!g_pairWaitLogged) logger::info("scripts: the scene check waits for OStim's scene files (being read); versions with a pairing are 'pending' until then");
				g_pairWaitLogged = true;
				return;
			}
			auto st = std::make_shared<Loaded>(*g_state);
			auto& all = st->all;
			st->pairsChecked = true;
			std::map<std::string, Slots> slots;   // lower-case scene id -> its slots: type, sex M, F or * (any)
			std::map<std::string, const json*> openings;
			const auto scenes = Scenes::All();
			for (const auto& s : scenes) {
				Slots list;
				bool  tagged = false;
				for (const auto& a : s.value("actors", json::array()))
					tagged = tagged || (a.is_object() && a.value("dominant", false));
				for (const auto& a : s.value("actors", json::array())) {
					const auto sex = Lower(StrOf(a, "intendedSex"));
					const auto type = a.is_object() && a.contains("type") && a["type"].is_string() ? a["type"].get<std::string>() : std::string("npc");
					const bool dom = tagged ? (a.is_object() && a.value("dominant", false)) : list.empty();
					list.push_back({ type, sex == "male" ? 'M' : sex == "female" ? 'F' : '*', dom ? "dom" : "" });
				}
				const auto key = Lower(StrOf(s, "id"));
				slots[key] = std::move(list);
				if (s["destination"].is_null()) openings.emplace(key, &s);
			}
			const auto slotsOf = [&](const std::string& a_scene) -> const Slots* { const auto it = slots.find(Lower(a_scene)); return it == slots.end() ? nullptr : &it->second; };
			// a type no actor-properties file gives: no actor can ever fit it (a typo, or the creature pack is missing)
			std::set<std::string> known;
			for (const auto& t : Scenes::ActorTypes())
				if (t.is_string()) known.insert(t.get<std::string>());
			std::size_t pairOff = 0, seated = 0;
			// A beat's effective scene and installed fallback candidates, with the original slot checks.
			const auto beatScenes = [](const json& beat) {
				std::vector<std::string> list;
				if (!beat.is_object()) return list;
				if (beat.contains("scene") && beat["scene"].is_string()) list.push_back(beat["scene"].get<std::string>());
				if (beat.contains("fallback") && beat["fallback"].is_string()) list.push_back(beat["fallback"].get<std::string>());
				else if (beat.contains("fallback") && beat["fallback"].is_array())
					for (const auto& f : beat["fallback"]) if (f.is_string()) list.push_back(f.get<std::string>());
				return list;
			};
			for (auto& [id, sc] : all.items()) {
				if (!sc.is_object() || !sc.contains("beats") || !sc["beats"].is_object()) continue;
				if (const auto o = st->off.find(id); o != st->off.end() && o->second == "invalid") continue;
				const auto ids = BeatIds(*st, id, sc);
				auto p = PairingOf(sc);
				const auto startBeat = StrOf(sc, "start");
				const auto opening = sc["beats"].find(startBeat);
				const bool missingOpening = opening != sc["beats"].end() && opening->contains("sceneMissing");
				std::size_t castSize = 1;
				if (missingOpening && p.empty() && sc.contains("cast") && sc["cast"].is_object())
					for (const auto& [role, actor] : sc["cast"].items())
						if (role != "player" && StrOf(actor, "id") != "player" && (!actor.is_object() || !actor.contains("optional") || actor["optional"] != true))
							++castSize;
				const auto setup = sc.value("setup", json::object());
				const auto furniture = setup.is_object() ? setup.value("furniture", json()) : json();
				const auto type = furniture.is_string() ? furniture.get<std::string>() : StrOf(furniture, "type");
				const Slots* first = nullptr;
				{
					const auto look = [&](const std::string& b) {
						if (first || !sc["beats"].contains(b)) return;
						const auto scene = StrOf(sc["beats"][b], "scene");
						const auto candidate = openings.find(Lower(scene));
						if (candidate == openings.end() || !Scene::SceneExists(scene)) return;
						const auto& data = *candidate->second;
						const auto& tags = data["tags"];
						// A fallback explicitly authored for the opening beat may use any stable scene.
						if (missingOpening && b != startBeat &&
							std::ranges::find(tags, "intro") == tags.end() && std::ranges::find(tags, "idle") == tags.end()) return;
						const auto on = StrOf(data, "furniture");
						if (!Scenes::FurnitureChildOf(type, on) && (type.empty() || !Scenes::FurnitureChildOf(on, type))) return;
						const auto s = slotsOf(scene);
						if (!s || s->size() < castSize || (!p.empty() && Seat(p, *s, {}).empty())) return;
						first = s;
						st->firstScene[id] = scene;
					};
					look(startBeat);
					for (const auto& b : ids) look(b);
				}
				if (first) {
					st->firstSlots[id] = *first;
					auto& dom = st->domSlots[id];
					for (const auto& x : *first) dom.push_back(x.role == "dom");
				}
				if (p.empty() || st->off.contains(id)) continue;
				if (first) {
					std::vector<std::vector<const Slots*>> beats;
					for (const auto& b : ids) {
						auto& list = beats.emplace_back();
						for (const auto& scene : beatScenes(sc["beats"][b]))
							if (const auto s = slotsOf(scene); s && !s->empty() && Scene::SceneExists(scene)) list.push_back(s);
					}
					if (auto q = Seat(p, *first, beats); !q.empty() && !SameSlots(q, p)) {
						logger::info("script {}: pairing {} seated as {} (the slot order of scene {})", id, SlotsText(p), SlotsText(q), st->firstScene[id]);
						sc["pairing"] = PairingJson(q);
						p = std::move(q);
						++seated;
					}
				}
				for (const auto& slot : p)
					if (!known.contains(slot.type))
						logger::warn("script {} (pack {}): pairing type '{}' is no installed actor-properties file's type: no actor fits it", id, StrOf(sc, "pack"), slot.type);
				std::string why;
				for (const auto& b : ids) {
					for (const auto& scene : beatScenes(sc["beats"][b])) {
						const auto s = slotsOf(scene);
						if (!s || !Scene::SceneExists(scene)) continue;
						if (SlotsFit(p, *s)) continue;
						why = "beat " + b + ": scene " + scene + " has " + std::to_string(s->size()) + " actors (" + SlotsText(*s) + "), the story's actors sit as " + SlotsText(p) +
						      (!Seat(p, *s, {}).empty() ? " (the same people in other slots: OStim keeps each actor in their slot for the whole scene)" : "");
						break;
					}
					if (!why.empty()) break;
				}
				if (why.empty()) continue;
				logger::warn("script {} (pack {}): {}: the version is off", id, StrOf(sc, "pack"), why);
				st->off[id] = "scenes";
				++pairOff;
			}
			if (seated) logger::info("scripts: {} pairings seated in their first scene's slot order", seated);
			if (pairOff) logger::warn("scripts: {} versions are off (a beat's scene does not fit their pairing)", pairOff);
			logger::info("scripts: scene check done ({} first scenes, {} versions off)", st->firstSlots.size(), pairOff);
			g_state = std::move(st);
		}

		std::shared_ptr<const Loaded> State()
		{
			std::scoped_lock l(g_lock);
			ResolveLocked();
			return g_state;
		}

		// Use the exact scene that supplied the slot order. A transition can be a beat, never the thread's opening.
		std::string StartSceneOf(const Loaded& a_st, const std::string& a_id)
		{
			const auto it = a_st.firstScene.find(a_id);
			return it == a_st.firstScene.end() ? std::string() : it->second;
		}
	}

	bool ResolveFallbacks()
	{
		std::scoped_lock l(g_lock);
		const bool was = g_resolved;
		g_canResolve = true;
		ResolveLocked();
		return g_resolved && !was;
	}

	bool CheckPairings()
	{
		std::scoped_lock l(g_lock);
		const bool was = g_state->pairsChecked;
		PairLocked();
		return g_state->pairsChecked && !was;
	}

	bool HasPairings()
	{
		const auto st = State();
		for (auto& [id, sc] : st->all.items())
			if (!PairingOf(sc).empty()) return true;
		return false;
	}

	std::string CanonicalId(const std::string& a_id) { return State()->ids.Resolve(a_id); }

	std::string CanonicalBeat(const std::string& a_script, const std::string& a_beat)
	{
		const auto st = State();
		const auto it = st->beatIds.find(st->ids.Resolve(a_script));
		return it == st->beatIds.end() ? a_beat : it->second.Resolve(a_beat);
	}

	json All() { return State()->all; }
	json PortraitStories() { return State()->portraitStories; }

	std::vector<std::string> NewerApiPacks() { return State()->newerApi; }

	std::string Status(const std::string& a_id)
	{
		const auto st = State();
		const auto id = st->ids.Resolve(a_id);
		const auto sc = st->all.find(id);
		if (sc == st->all.end()) return st->newerApiScripts.contains(FoldId(a_id)) ? "newer-api" : "unknown-script";
		if (const auto off = st->off.find(id); off != st->off.end()) return off->second;
		if (!st->pairsChecked) return "pending";

		std::set<std::string> names;
		if (StartSceneOf(*st, id).empty() || st->soloFallbacks.contains(id)) {
			names = sc->value("missingAnimationPacks", std::set<std::string>{});
			if (names.empty()) return "missing:opening-scene";
		} else {
			// A resolved stand-in still contributes to MissingAnimations, but only a beat with no stand-in fails this check.
			const auto req = st->animationRequirements.find(StrOf(*sc, "pack"));
			const json empty;
			const auto& requirements = req == st->animationRequirements.end() ? empty : req->second;
			for (const auto& beat : (*sc)["beats"]) {
				if (const auto scene = StrOf(beat, "sceneMissing"); !scene.empty() && StrOf(beat, "scene").empty())
					names.insert(AnimationPack(scene, requirements));
			}
			if (names.empty()) return {};
		}

		std::string out = "missing:";
		for (auto it = names.begin(); it != names.end(); ++it) {
			if (it != names.begin()) out += ", ";
			out += *it;
		}
		return out;
	}

	json Get(const std::string& a_id)
	{
		const auto st = State();
		const auto it = st->all.find(st->ids.Resolve(a_id));
		return it == st->all.end() ? json() : *it;
	}

	std::string Story(const std::string& a_id) { return StoryOf(*State(), a_id); }

	std::vector<std::string> Versions(const std::string& a_id)
	{
		const auto st = State();
		const auto id = st->ids.Resolve(a_id);
		const auto v = st->versionOf.find(id);
		const auto it = st->groups.find(v == st->versionOf.end() ? id : v->second);
		return it == st->groups.end() ? std::vector<std::string>{} : it->second;
	}

	std::string StartScene(const std::string& a_id)
	{
		try {
			const auto st = State();
			return StartSceneOf(*st, st->ids.Resolve(a_id));
		} catch (const std::exception& e) {
			logger::error("script {}: start scene: {}", a_id, e.what());
			return {};
		}
	}

	std::vector<std::string> Triggers(const json& a_script)
	{
		if (!a_script.is_object() || !a_script.contains("trigger")) return { "manual" };
		if (a_script["trigger"].is_string()) return { a_script["trigger"].get<std::string>() };
		std::vector<std::string> out;
		if (a_script["trigger"].is_array())
			for (const auto& t : a_script["trigger"])
				if (t.is_string()) out.push_back(t.get<std::string>());
		return out;
	}

	bool IsWatch(const std::string& a_id)
	{
		try {
			const auto sc = Get(a_id);
			return sc.is_object() && sc.contains("watch") && sc["watch"].is_boolean() && sc["watch"].get<bool>();
		} catch (...) {
			return false;
		}
	}

	bool TestOnly(const json& a_script)
	{
		const auto t = Triggers(a_script);
		return !t.empty() && std::ranges::all_of(t, [](const std::string& s) { return s == "test"; });
	}

	namespace
	{
		std::int64_t NowMs() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

		using RoleMap = std::map<std::string, RE::Actor*>;

		// The cast bound to the actors, once, on the order they are given in (so `positions` and `dominant` name actors,
		// whatever slot they end up in; CheckCore.bindCast): "player" (or id "player") is the player; a role with a
		// character id takes the first actor with that id (any letter case); the other roles, in cast (file) order, take
		// the actors left that are not the player, in the given order. False when a role that is not optional finds none.
		bool BindIn(const std::vector<std::string>& a_order, const json& a_sc, const std::vector<RE::Actor*>& a_actors, RoleMap& a_out,
			const RoleMap* a_preferred = nullptr)
		{
			a_out.clear();
			if (!a_sc.is_object() || !a_sc.contains("cast") || !a_sc["cast"].is_object()) return true;
			const auto  pc = RE::PlayerCharacter::GetSingleton();
			const auto& cast = a_sc["cast"];
			std::vector<std::pair<RE::Actor*, std::string>> others;   // with their character ids, once
			for (const auto a : a_actors)
				if (a && a != pc) others.emplace_back(a, Characters::IdOf(a));
			std::set<RE::Actor*> used;
			const auto optional = [](const json& c) { return c.is_object() && c.contains("optional") && c["optional"].is_boolean() && c["optional"].get<bool>(); };
			const auto prefer = [&](const std::string& a_role) -> RE::Actor* {
				if (!a_preferred) return nullptr;
				const auto it = a_preferred->find(a_role);
				return it != a_preferred->end() ? it->second : nullptr;
			};
			for (const auto& role : a_order) {
				const auto& c = cast[role];
				const auto  id = StrOf(c, "id");
				if (role == "player" || id == "player") {
					a_out[role] = pc;
					continue;
				}
				if (id.empty()) continue;
				const auto matches = [&](const auto& o) { return !used.contains(o.first) && SameIdNoCase(o.second, id); };
				auto it = others.end();
				if (const auto actor = prefer(role))
					it = std::ranges::find_if(others, [&](const auto& o) { return o.first == actor && matches(o); });
				if (it == others.end()) it = std::ranges::find_if(others, matches);
				if (it == others.end()) {
					if (optional(c)) continue;
					return false;
				}
				used.insert(it->first);
				a_out[role] = it->first;
			}
			// Retain actors for shared unnamed roles before giving unbound roles the remaining slots.
			if (a_preferred) {
				for (const auto& role : a_order) {
					if (a_out.contains(role) || !StrOf(cast[role], "id").empty()) continue;
					const auto actor = prefer(role);
					if (actor && std::ranges::find(others, actor, [](const auto& a_entry) { return a_entry.first; }) != others.end() && used.insert(actor).second)
						a_out[role] = actor;
				}
			}
			for (const auto& role : a_order) {
				const auto& c = cast[role];
				if (a_out.contains(role) || !StrOf(c, "id").empty()) continue;
				const auto it = std::ranges::find_if(others, [&](const auto& o) { return !used.contains(o.first); });
				if (it == others.end()) {
					if (optional(c)) continue;
					return false;
				}
				used.insert(it->first);
				a_out[role] = it->first;
			}
			return true;
		}
	}

	void AllowTest() { g_testUntil = NowMs() + 10000; }
	bool TestAllowed() { return NowMs() < g_testUntil.load(); }

	bool Bind(const json& a_script, const std::vector<RE::Actor*>& a_actors, std::map<std::string, RE::Actor*>& a_out)
	{
		std::vector<std::string> order;
		if (a_script.is_object() && a_script.contains("cast") && a_script["cast"].is_object())
			for (const auto& [r, v] : a_script["cast"].items()) order.push_back(r);
		return BindIn(order, a_script, a_actors, a_out);
	}

	namespace
	{
		// requires.where: the player's place and situation, as the quest plugin's conditions read them (js/quest-core.js
		// PLACES: a kind of place is its Skyrim.esm LocType* keyword on the current location, LocationHasKeyword; a
		// location id passes in it or its children, GetInCurrentLoc). true when every given part holds
		bool WherePasses(const json& a_w)
		{
			static const std::map<std::string, RE::FormID> kPlaces = {
				{ "inn", 0x01CB87 }, { "home", 0x0FC1A3 }, { "house", 0x01CB85 }, { "dwelling", 0x0130DC }, { "city", 0x013168 },
				{ "town", 0x013166 }, { "settlement", 0x013167 }, { "store", 0x01CB86 }, { "temple", 0x01CD56 }, { "castle", 0x01CD57 },
				{ "guild", 0x01CD5A }, { "farm", 0x018EF0 }, { "mine", 0x018EF1 }, { "jail", 0x01CD59 }, { "dungeon", 0x0130DB }, { "camp", 0x0130DF }
			};
			const auto pc = RE::PlayerCharacter::GetSingleton();
			if (!pc || !a_w.is_object()) return true;
			if (a_w.contains("places") && a_w["places"].is_array() && !a_w["places"].empty()) {
				const auto loc = pc->GetCurrentLocation();
				bool any = false;
				for (const auto& p : a_w["places"]) {
					if (!p.is_string() || !loc) continue;
					const auto name = p.get<std::string>();
					if (const auto it = kPlaces.find(name); it != kPlaces.end()) {
						const auto kw = RE::TESForm::LookupByID<RE::BGSKeyword>(it->second);
						any = any || (kw && loc->HasKeyword(kw));
					} else if (const auto want = FormOf(name) ? FormOf(name)->As<RE::BGSLocation>() : nullptr) {
						for (auto l = loc; l && !any; l = l->parentLoc) any = l == want;
					}
				}
				if (!any) return false;
			}
			const auto flag = [&](const char* k, bool v) { return !(a_w.contains(k) && a_w[k].is_boolean()) || a_w[k].get<bool>() == v; };
			const auto cell = pc->GetParentCell();
			if (!flag("indoors", cell && cell->IsInteriorCell())) return false;
			if (!flag("sneaking", pc->IsSneaking()) || !flag("riding", pc->IsOnMount()) || !flag("fighting", pc->IsInCombat())) return false;
			if (a_w.contains("weather") && a_w["weather"].is_string()) {
				const auto sky = RE::Sky::GetSingleton();
				const auto wx = sky ? sky->currentWeather : nullptr;
				const auto w = a_w["weather"].get<std::string>();
				using F = RE::TESWeather::WeatherDataFlag;
				const auto has = [&](F a_f) { return wx && wx->data.flags.any(a_f); };
				if (w == "clear" && !has(F::kPleasant)) return false;
				if (w == "cloudy" && !has(F::kCloudy)) return false;
				if (w == "rain" && !has(F::kRainy)) return false;
				if (w == "snow" && !has(F::kSnow)) return false;
			}
			return true;
		}

		// the script's `requires` (all but furniture, which OStimVN.CheckScript checks in Papyrus): "" or the key
		std::string RequiresWhy(const json& rq, const json& cast, const std::map<std::string, RE::Actor*>& roles)
		{
			if (!rq.is_object()) return {};
			const auto  pc = RE::PlayerCharacter::GetSingleton();
			auto role = [&](const std::string& r) -> RE::Actor* { return roles.contains(r) ? roles.at(r) : nullptr; };

			if (rq.contains("quest")) {
				for (auto& [ref, cond] : rq["quest"].items()) {
					const auto q = FormOf(ref) ? FormOf(ref)->As<RE::TESQuest>() : nullptr;
					if (!q || !Compare(q->GetCurrentStageID(), cond)) return "quest";
				}
			}
			if (rq.contains("global")) {
				for (auto& [ref, cond] : rq["global"].items()) {
					const auto g = FormOf(ref) ? FormOf(ref)->As<RE::TESGlobal>() : nullptr;
					if (!g || !Compare(g->value, cond)) return "global";
				}
			}
			if (rq.contains("follower")) {
				const auto list = rq["follower"].is_array() ? rq["follower"] : json::array({ rq["follower"] });
				for (const auto& r : list)
					if (!r.is_string() || !IsFollower(role(r.get<std::string>()))) return "not-follower";
			}
			if (rq.contains("rank")) {
				for (auto& [r, cond] : rq["rank"].items())
					if (!role(r) || !Compare(RankOf(role(r), pc), cond)) return "rank";
			}
			if (rq.contains("item")) {
				for (auto& [ref, n] : rq["item"].items()) {
					const auto f = FormOf(ref);
					const auto b = f ? f->As<RE::TESBoundObject>() : nullptr;
					if (!b || !n.is_number() || ItemCount(b) < n.get<int>()) return "item";
				}
			}
			if (rq.contains("hour") && rq["hour"].is_array() && rq["hour"].size() == 2 && rq["hour"][0].is_number() && rq["hour"][1].is_number()) {
				const auto cal = RE::Calendar::GetSingleton();
				const float h = cal ? cal->GetHour() : 12.0f;
				const float from = rq["hour"][0].get<float>(), to = rq["hour"][1].get<float>();
				const bool  in = from <= to ? (h >= from && h < to) : (h >= from || h < to);   // [18, 4] wraps midnight
				if (!in) return "hour";
			}
			if (rq.contains("flags")) {
				for (auto& [k, cond] : rq["flags"].items())
					if (!Compare(GetFlag(k), cond)) return "flags";
			}
			if (rq.contains("nearby")) {
				for (auto& [r, dist] : rq["nearby"].items()) {
					const auto radius = dist.is_number() ? dist.get<float>() : 2000.0f;
					if (const auto a = role(r)) {
						if (pc && a->GetPosition().GetDistance(pc->GetPosition()) > radius) return "nearby";
					} else {
						const auto id = cast.contains(r) ? StrOf(cast[r], "id") : std::string();
						if (id.empty() || !NearbyById(id, radius)) return "nearby";
					}
				}
			}
			if (rq.contains("where") && !WherePasses(rq["where"])) return "where";
			if (rq.contains("condition") && rq["condition"].is_string()) {
				const auto f = FormOf(rq["condition"].get<std::string>());
				const auto perk = f ? f->As<RE::BGSPerk>() : nullptr;
				RE::Actor* subject = nullptr;
				for (auto& [r, a] : roles)
					if (a && a != pc) { subject = a; break; }
				if (!perk || !perk->perkConditions.IsTrue(subject ? subject : pc, pc)) return "condition";
			}
			return {};
		}

	}

	json CheckRequirements(const std::string& a_script, const json& a_list, const std::map<std::string, RE::Actor*>& a_roles)
	{
		const auto st = State();
		const auto& sc = st->all.at(st->ids.Resolve(a_script));
		const auto cast = sc.value("cast", json::object());
		auto passes = json::array();
		for (const auto& rq : a_list)
			passes.push_back(BadRequirements(rq).empty() && !rq.contains("furniture") && RequiresWhy(rq, cast, a_roles).empty());
		return passes;
	}

	namespace
	{

		// an actor as OStim matches it to a slot: its type (Scenes::ActorType) and its sex (Scene::SlotSex: M, F or B)
		struct Who
		{
			std::string type;
			char        sex = 'M';
		};
		using WhoMap = std::map<RE::Actor*, Who>;

		WhoMap WhoOf(const std::vector<RE::Actor*>& a_actors)
		{
			WhoMap out;
			for (const auto a : a_actors)
				if (a && !out.contains(a)) out[a] = { Scenes::ActorType(a), Scene::SlotSex(a) };
			return out;
		}

		// Does each actor fit its slot (a pairing's or a scene's)? The type must be equal (OStim: condition.type ==
		// other.type); then the sex, as OStim fills slots: 'B' (a female OStim lets take male slots, "futa uses male
		// role") fits M and F when a_loose, else only F (her game sex), so a version written for the game sexes is preferred.
		bool Fits(const Slots& a_slots, const std::vector<RE::Actor*>& a_actors, const WhoMap& a_who, bool a_loose)
		{
			if (a_slots.size() != a_actors.size()) return false;
			for (std::size_t i = 0; i < a_actors.size(); ++i) {
				const auto it = a_who.find(a_actors[i]);
				if (it == a_who.end() || it->second.type != a_slots[i].type) return false;
				const auto p = a_slots[i].sex;
				if (p == '*') continue;
				const auto s = it->second.sex;
				if (s == 'B' ? !(a_loose || p == 'F') : p != s) return false;
			}
			return true;
		}

		bool TypesFit(const Slots& a_slots, const std::vector<RE::Actor*>& a_actors, const WhoMap& a_who)
		{
			if (a_slots.size() != a_actors.size()) return false;
			for (std::size_t i = 0; i < a_actors.size(); ++i) {
				const auto it = a_who.find(a_actors[i]);
				if (it == a_who.end() || it->second.type != a_slots[i].type) return false;
			}
			return true;
		}

		RE::Actor* RoleActor(const std::string& a_name, const RoleMap& a_roles)
		{
			if (a_name == "player") return RE::PlayerCharacter::GetSingleton();
			const auto it = a_roles.find(a_name);
			return it == a_roles.end() ? nullptr : it->second;
		}

		struct Arranged
		{
			std::vector<RE::Actor*> actors;
			std::string             why;
		};

		// The actor order for a new thread, one rule for every story (CheckCore.seatOrder, tools/test-seating.js). Of the
		// permutations of the given order (index permutations from the identity; more than 8 actors keep the given
		// order), those that fit the pairing and the start scene's slots (types; sexes while OStim's "intended sex only"
		// is on, else a sex fit is only preferred), ranked by:
		//   1. setup.dominant's actors on the first scene's dominant slots, the others off them (most matches),
		//   2. setup.positions kept (most of its actors in their slot),
		//   3. the given order (the first permutation).
		// Then OStim itself is asked, best first, whether the order fulfils the start scene (Scene::FulfilsStart: its
		// actor requirements too) for new threads. Migration keeps the arrangement but OStim picks its own opening.
		Arranged Arrange(const Loaded& a_st, const std::string& a_id, const json& a_sc, const RoleMap& a_roles, const std::vector<RE::Actor*>& a_actors,
			const Slots& a_pairing, const Slots* a_first, const std::string& a_start, const WhoMap& a_who, bool a_loose, bool a_checkStart)
		{
			const auto n = a_actors.size();
			const auto setup = a_sc.contains("setup") && a_sc["setup"].is_object() ? a_sc["setup"] : json::object();
			std::set<RE::Actor*>    doms;
			std::vector<RE::Actor*> pinned;
			if (setup.contains("dominant") && setup["dominant"].is_array())
				for (const auto& r : setup["dominant"])
					if (const auto a = r.is_string() ? RoleActor(r.get<std::string>(), a_roles) : nullptr; a && std::ranges::find(a_actors, a) != a_actors.end()) doms.insert(a);
			if (setup.contains("positions") && setup["positions"].is_array())
				for (const auto& r : setup["positions"])
					if (const auto a = r.is_string() ? RoleActor(r.get<std::string>(), a_roles) : nullptr;
						a && std::ranges::find(a_actors, a) != a_actors.end() && std::ranges::find(pinned, a) == pinned.end())
						pinned.push_back(a);
			const auto  ds = a_st.domSlots.find(a_id);
			const auto* dom = !doms.empty() && ds != a_st.domSlots.end() && ds->second.size() == n ? &ds->second : nullptr;
			const bool  sexOnly = Scene::IntendedSexOnly();
			const bool  scene = a_first && a_first->size() == n;

			struct Cand
			{
				std::vector<RE::Actor*> actors;
				int                     sexFit, dom, kept;
				std::size_t             rank;
			};
			std::vector<Cand>        cands;
			std::vector<std::size_t> idx(n);
			std::iota(idx.begin(), idx.end(), std::size_t{ 0 });
			std::size_t rank = 0;
			do {
				const auto r = rank++;
				std::vector<RE::Actor*> t;
				for (const auto i : idx) t.push_back(a_actors[i]);
				if (!a_pairing.empty() && !Fits(a_pairing, t, a_who, a_loose)) continue;
				int sexFit = 1;
				if (scene) {
					if (!TypesFit(*a_first, t, a_who)) continue;
					sexFit = Fits(*a_first, t, a_who, a_loose) ? 1 : 0;
					if (!sexFit && sexOnly) continue;
				}
				int d = 0, k = 0;
				if (dom)
					for (std::size_t i = 0; i < n; ++i) d += doms.contains(t[i]) == (*dom)[i];
				for (std::size_t i = 0; i < pinned.size() && i < n; ++i) k += t[i] == pinned[i];
				cands.push_back({ std::move(t), sexFit, d, k, r });
			} while (n <= 8 && std::next_permutation(idx.begin(), idx.end()));
			if (cands.empty()) return { {}, "sexes" };
			std::ranges::sort(cands, [](const Cand& a, const Cand& b) {
				if (a.sexFit != b.sexFit) return a.sexFit > b.sexFit;
				if (a.dom != b.dom) return a.dom > b.dom;
				if (a.kept != b.kept) return a.kept > b.kept;
				return a.rank < b.rank;
			});
			for (const auto& c : cands) {
				const auto ok = a_checkStart ? Scene::FulfilsStart(c.actors, a_start) : std::nullopt;
				if (!ok || *ok) {
					if (dom && static_cast<std::size_t>(c.dom) < n)
						logger::info("script {}: {} of {} actors sit in a slot that matches their dom / sub (no order that fits allows more)", a_id, c.dom, n);
					return { c.actors, "" };
				}
			}
			logger::warn("script {}: OStim says no order of these actors fulfils the start scene {} (its actor requirements): it would drop it", a_id, a_start);
			return { {}, "requirements" };
		}

		struct Eval
		{
			std::string             why;
			int                     stage = -1;   // how far the version got: cast 0, actors 1, sexes 2, the rest 3, ok 4
			std::vector<RE::Actor*> actors;
			RoleMap                 roles;
		};

		enum class CastUse { Running, Starting, JoinInput, Joined };

		Eval Evaluate(const Loaded& a_st, const std::string& a_id, const std::vector<RE::Actor*>& a_actors, const WhoMap& a_who, CastUse a_use, bool a_loose,
			const RoleMap* a_given)
		{
			if (!a_st.all.contains(a_id)) return { "unknown-script", 0, {}, {} };
			const auto& sc = a_st.all[a_id];
			const bool starting = a_use == CastUse::Starting;
			const bool arrange = starting || a_use == CastUse::JoinInput;
			const bool joining = a_use == CastUse::JoinInput || a_use == CastUse::Joined;
			const bool watch = sc.contains("watch") && sc["watch"].is_boolean() && sc["watch"].get<bool>();
			if (watch) {
				if (joining) return { "watch", 0, {}, {} };
				if (std::ranges::any_of(a_actors, [](const RE::Actor* a) { return a && a->IsPlayerRef(); })) return { "cast", 0, {}, {} };
			}
			const auto  off = a_st.off.find(a_id);
			if (off != a_st.off.end() && off->second == "invalid") return { "invalid", 3, {}, {} };
			RoleMap roles;
			// a binding made before (StartScript's, for the same actors): kept, so each role keeps its actor
			const bool given = a_given && std::ranges::all_of(*a_given, [&](const auto& kv) { return kv.second && std::ranges::find(a_actors, kv.second) != a_actors.end(); });
			if (given && !joining) roles = *a_given;
			else if (!BindIn(CastIds(a_st, a_id, sc), sc, a_actors, roles, joining ? a_given : nullptr)) return { "cast", 0, {}, {} };
			const auto p = PairingOf(sc);
			const auto fs = a_st.firstSlots.find(a_id);
			const Slots* first = fs == a_st.firstSlots.end() ? nullptr : &fs->second;
			const auto start = StartSceneOf(a_st, a_id);
			if (!p.empty() && a_actors.size() != p.size()) return { "actors", 1, {}, {} };
			if (p.empty()) {
				// no pairing: the start scene's actor count is the story's (a solo scene: the player alone). OStim can't start
				// or move a thread with another count, so it isn't offered there either (Offers, Play)
				std::size_t want = first ? first->size() : 0;
				if (!want)
					if (const auto types = Scenes::SlotTypes(start)) want = types->size();
				if (want && want != a_actors.size()) return { "actors", 1, {}, {} };
			}
			auto ordered = a_actors;
			if (arrange) {
				auto ar = Arrange(a_st, a_id, sc, roles, a_actors, p, first, start, a_who, a_loose, starting);
				if (!ar.why.empty()) return { ar.why, 2, {}, {} };
				ordered = std::move(ar.actors);
			} else if (!p.empty() && !Fits(p, ordered, a_who, a_loose)) {
				return { "sexes", 2, {}, {} };   // a running scene: OStim's slot order
			}
			if (a_use == CastUse::Joined && first &&
				(!TypesFit(*first, ordered, a_who) || (Scene::IntendedSexOnly() && !Fits(*first, ordered, a_who, a_loose))))
				return { "sexes", 2, {}, {} };
			if (off != a_st.off.end()) return { off->second, 3, {}, {} };
			// A new thread needs the resolved opening. Existing threads with a pairing also need the slot check.
			if ((!p.empty() || starting || joining) && !a_st.pairsChecked) return { "pending", 3, {}, {} };
			// a new thread can't take an actor that is already in an OStim thread (OStim would refuse the start)
			if (starting)
				for (const auto a : a_actors)
					if (Scene::InAnyThread(a)) {
						logger::debug("start {}: OStim reports actor {:08X} in a thread", a_id, a->GetFormID());
						return { "busy", 3, {}, {} };
					}
			// a watch story: the player is not in the thread, but watches and may join: no thread of theirs runs, and the
			// cast is in the player's cell (OStim ends an NPC thread whose scene the player has left)
			if (starting && watch) {
				if (Scene::PlayerThreadRunning()) {
					logger::debug("start {}: another scene owns the overlay or OStim's player thread is active", a_id);
					return { "busy", 3, {}, {} };
				}
				const auto pc = RE::PlayerCharacter::GetSingleton();
				const auto cell = pc ? pc->GetParentCell() : nullptr;
				for (const auto a : a_actors)
					if (!cell || a->GetParentCell() != cell) return { "cell", 3, {}, {} };
			}
			if (auto why = RequiresWhy(sc.value("requires", json()), sc.value("cast", json::object()), roles); !why.empty()) return { why, 3, {}, {} };
			return { "", 4, std::move(ordered), std::move(roles) };
		}

		Eval EvaluateSoloSource(const Loaded& a_st, const std::string& a_id, const std::vector<RE::Actor*>& a_actors,
			const WhoMap& a_who, bool a_loose)
		{
			// The creature's type can disappear with its animation pack. Only infer it for the named cast member.
			const auto player = RE::PlayerCharacter::GetSingleton();
			const auto& sc = a_st.all[a_id];
			auto who = a_who;
			if (a_actors.size() == 2 && who.contains(player)) {
				auto* partner = a_actors[a_actors[0] == player ? 1 : 0];
				if (auto it = who.find(partner); it != who.end() && it->second.type.empty()) {
					RoleMap roles;
					if (BindIn(CastIds(a_st, a_id, sc), sc, a_actors, roles) &&
						std::ranges::any_of(roles, [&](const auto& r) {
							return r.second == partner && !StrOf(sc["cast"][r.first], "id").empty();
						})) {
						const auto pairing = PairingOf(sc);
						it->second.type = std::ranges::find_if(pairing, [](const Slot& x) { return x.type != "npc"; })->type;
					}
				}
			}
			return Evaluate(a_st, a_id, a_actors, who, CastUse::Starting, a_loose, nullptr);
		}

		bool SameActors(const std::vector<RE::Actor*>& a_a, const std::vector<RE::Actor*>& a_b)
		{
			return a_a.size() == a_b.size() && std::ranges::all_of(a_a, [&](RE::Actor* x) { return std::ranges::find(a_b, x) != a_b.end(); });
		}
	}

	static Pick ChooseFor(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, CastUse a_use, const RoleMap* a_roles,
		const std::set<std::string>* a_except, bool a_exactVersion = false)
	{
		try {
			const bool starting = a_use == CastUse::Starting;
			const auto st = State();
			const auto id = st->ids.Resolve(a_id);
			const auto sc = st->all.find(id);
			if (sc == st->all.end()) return { "", {}, "unknown-script", {} };
			std::vector<std::string> cands{ id };
			if (!a_exactVersion && !sc->contains("versionOf")) {   // a version asked by its own id: only that one
				if (const auto g = st->groups.find(id); g != st->groups.end()) cands = g->second;
			}
			std::set<std::string> except;
			if (a_except) {
				for (const auto& v : *a_except) except.insert(st->ids.Resolve(v));
				std::erase_if(cands, [&](const std::string& c) { return except.contains(c); });
			}
			Eval       best;
			const auto who = WhoOf(a_actors);   // types and sexes, once (perk conditions per actor)
			// each version in file order, tried in full (every order of the actors, for a new thread) before the next. First
			// with the game sexes; then, when an actor may take either sex's slot in OStim (futa), with that too.
			const bool both = std::ranges::any_of(who, [](const auto& w) { return w.second.sex == 'B'; });
			const auto remember = [&](const std::string& id, Eval e) {
				Pick pick{ id, std::move(e.actors), "", std::move(e.roles) };
				if (starting) {
					std::scoped_lock l(g_pickLock);
					g_lastPicks[id] = pick;
				}
				return pick;
			};
			std::vector<std::string> solo;
			for (int loose = 0; loose < (both ? 2 : 1); ++loose) {
				for (const auto& c : cands) {
					auto e = Evaluate(*st, c, a_actors, who, a_use, loose == 1, a_roles);
					const auto fallback = st->soloFallbacks.find(c);
					if (starting && !a_roles && fallback != st->soloFallbacks.end() && a_actors.size() == 2) {
						e = EvaluateSoloSource(*st, c, a_actors, who, loose == 1);
						if (e.why.empty()) {
							if (!except.contains(fallback->second) &&
								!StartSceneOf(*st, fallback->second).empty() &&
								std::ranges::find(solo, fallback->second) == solo.end())
								solo.push_back(fallback->second);
							e = { "scenes", 3, {}, {} };
						}
					}
					if (e.why.empty()) return remember(c, std::move(e));
					if (e.stage > best.stage) best = std::move(e);
				}
			}
			const auto player = RE::PlayerCharacter::GetSingleton();
			if (who.contains(player))
				for (const auto& c : solo) {
					auto e = Evaluate(*st, c, { player }, who, CastUse::Starting, both, nullptr);
					if (e.why.empty()) return remember(c, std::move(e));
				}
			return { "", {}, best.why.empty() ? std::string("unknown-script") : best.why, {} };
		} catch (const std::exception& e) {
			logger::error("script {}: {} (a field of an unexpected type?): it can't play", a_id, e.what());
			return { "", {}, "invalid", {} };
		}
	}

	Pick Choose(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, bool a_newThread, const RoleMap* a_roles,
		const std::set<std::string>* a_except)
	{
		return ChooseFor(a_id, a_actors, a_newThread ? CastUse::Starting : CastUse::Running, a_roles, a_except);
	}

	Pick ArrangeJoin(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, const RoleMap& a_roles,
		const std::set<std::string>& a_tried)
	{
		return ChooseFor(a_id, a_actors, CastUse::JoinInput, &a_roles, &a_tried);
	}

	Pick CheckJoinVersion(const std::string& a_version, const std::vector<RE::Actor*>& a_actors, const RoleMap* a_roles)
	{
		return ChooseFor(a_version, a_actors, CastUse::Joined, a_roles, nullptr, true);
	}

	std::optional<Pick> LastPick(const std::string& a_version)
	{
		const auto id = CanonicalId(a_version);
		std::scoped_lock l(g_pickLock);
		const auto it = g_lastPicks.find(id);
		return it == g_lastPicks.end() ? std::nullopt : std::optional<Pick>(it->second);
	}

	std::map<std::string, RE::Actor*> Roles(const std::string& a_id, const std::vector<RE::Actor*>& a_actors)
	{
		std::map<std::string, RE::Actor*> out;
		try {
			const auto st = State();
			const auto id = st->ids.Resolve(a_id);
			if (const auto sc = st->all.find(id); sc != st->all.end()) BindIn(CastIds(*st, id, *sc), *sc, a_actors, out);
		} catch (const std::exception& e) {
			logger::error("script {}: binding the cast: {}", a_id, e.what());
		}
		return out;
	}

	std::string Check(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, bool a_newThread)
	{
		return Choose(a_id, a_actors, a_newThread).why;
	}

	std::string CheckVersion(const std::string& a_versionId, const std::vector<RE::Actor*>& a_actors)
	{
		try {
			const auto st = State();
			return Evaluate(*st, st->ids.Resolve(a_versionId), a_actors, WhoOf(a_actors), CastUse::Running, true, nullptr).why;   // OStim has seated them: its sex rule
		} catch (const std::exception& e) {
			logger::error("script {}: {}", a_versionId, e.what());
			return "invalid";
		}
	}

	// the story versions with trigger "scene" whose start scene this is: per story the first version (file order) that
	// fits these actors AND starts here; of those, the one with the highest priority
	Pick AutoFor(const std::string& a_sceneId, const std::vector<RE::Actor*>& a_actors)
	{
		if (a_sceneId.empty()) return {};
		try {
			const auto st = State();
			const auto who = WhoOf(a_actors);
			const bool both = std::ranges::any_of(who, [](const auto& w) { return w.second.sex == 'B'; });
			Pick       best;
			double     bestPriority = -1e9;
			for (const auto& [main, list] : st->groups) {
				for (const auto& v : list) {
					const auto t = Triggers(st->all[v]);
					if (std::ranges::find(t, "scene") == t.end() || Lower(StartSceneOf(*st, v)) != Lower(a_sceneId)) continue;
					Eval e;
					for (int loose = 0; loose < (both ? 2 : 1); ++loose) {
						e = Evaluate(*st, v, a_actors, who, CastUse::Running, loose == 1, nullptr);
						if (e.why.empty()) break;
					}
					if (!e.why.empty()) continue;
					if (const auto pr = NumOf(st->all[v], "priority", 0.0); pr > bestPriority) {
						bestPriority = pr;
						best = { v, std::move(e.actors), "", std::move(e.roles) };
					}
					break;   // this story's first version that fits and starts here
				}
			}
			return best;
		} catch (const std::exception& e) {
			logger::error("scene {}: picking a story: {}", a_sceneId, e.what());
			return {};
		}
	}

	json Offers(const std::vector<RE::Actor*>& a_actors)
	{
		json out = json::array();
		try {
			const auto st = State();
			std::vector<std::pair<double, json>> list;
			for (const auto& [main, versions] : st->groups) {
				const auto& sc = st->all[main];
				const auto  t = Triggers(sc);
				if (std::ranges::find(t, "manual") == t.end() || !Check(main, a_actors).empty()) continue;
				list.push_back({ NumOf(sc, "priority", 0.0), json{ { "id", main }, { "title", sc.contains("title") ? sc["title"] : json(main) } } });
			}
			std::ranges::stable_sort(list, [](const auto& a, const auto& b) { return a.first > b.first; });
			for (auto& [p, o] : list) out.push_back(std::move(o));
		} catch (const std::exception& e) {
			logger::error("offers: {}", e.what());
		}
		return out;
	}

	std::vector<RE::Actor*> Order(const std::string& a_id, const std::vector<RE::Actor*>& a_actors)
	{
		auto pick = Choose(a_id, a_actors, true);
		if (!pick.actors.empty() || a_actors.size() != 2) return pick.actors;
		// Papyrus orders the chosen version by its own id, after checking its required furniture.
		const auto st = State();
		const auto who = WhoOf(a_actors);
		const auto player = RE::PlayerCharacter::GetSingleton();
		const auto id = st->ids.Resolve(a_id);
		if (!who.contains(player) || StartSceneOf(*st, id).empty()) return {};
		for (const auto& [source, solo] : st->soloFallbacks)
			if (solo == id && EvaluateSoloSource(*st, source, a_actors, who, true).why.empty())
				return Choose(id, { player }, true).actors;
		return {};
	}

	std::vector<RE::Actor*> Dominant(const std::string& a_id, const std::vector<RE::Actor*>& a_actors)
	{
		std::vector<RE::Actor*> out;
		try {
			const auto sc = Get(a_id);
			if (!sc.is_object() || !sc.contains("setup") || !sc["setup"].is_object()) return out;
			const auto& setup = sc["setup"];
			if (!setup.contains("dominant") || !setup["dominant"].is_array()) return out;
			// the binding the order was made with (OrderActors, the same actors), so the dominant roles are the same actors
			std::map<std::string, RE::Actor*> roles;
			if (const auto last = LastPick(a_id); last && SameActors(last->actors, a_actors)) roles = last->roles;
			else roles = Roles(a_id, a_actors);
			for (const auto& r : setup["dominant"])
				if (const auto a = r.is_string() ? RoleActor(r.get<std::string>(), roles) : nullptr; a && std::ranges::find(out, a) == out.end()) out.push_back(a);
		} catch (const std::exception& e) {
			logger::error("script {}: setup.dominant: {}", a_id, e.what());
		}
		return out;
	}

	json Setup(const std::string& a_id)
	{
		const auto sc = Get(a_id);
		return sc.is_object() && sc.contains("setup") && sc["setup"].is_object() ? sc["setup"] : json::object();
	}

	std::vector<RE::Actor*> NearbyCharacters(const std::vector<std::string>& a_ids, float a_radius)
	{
		std::vector<RE::Actor*> out;
		for (const auto& id : a_ids)
			if (const auto a = NearbyById(id, a_radius)) out.push_back(a);
		return out;
	}

	std::int32_t GetFlag(const std::string& a_key)
	{
		std::scoped_lock l(g_lock);
		const auto it = g_flags.find(FoldId(a_key));
		return it == g_flags.end() ? 0 : it->second;
	}

	void SetFlag(const std::string& a_key, std::int32_t a_value)
	{
		{
			std::scoped_lock l(g_lock);
			g_flags[FoldId(a_key)] = a_value;
		}
		Quests::FlagsChanged();   // the dialogue gates of quest starts read flags
	}

	json ApplySets(const json& a_sets, bool a_notifyQuests)
	{
		json before = json::object();
		if (!a_sets.is_object()) return before;
		{
			std::scoped_lock l(g_lock);
			std::set<std::string> touched;
			for (auto& [k, v] : a_sets.items()) {
				const auto key = FoldId(k);
				const auto it = g_flags.find(key);
				const auto old = it == g_flags.end() ? 0 : it->second;
				std::int32_t value = 0;
				if (v.is_number_integer()) value = v.get<std::int32_t>();
				else if (v.is_string()) {
					const auto& text = v.get_ref<const std::string&>();
					try {
						const auto n = std::stoi(text);
						value = (text.front() == '+' || text.front() == '-') ? old + n : n;
					} catch (...) {
						continue;
					}
				} else continue;
				if (touched.insert(key).second) before[k] = old;
				g_flags[key] = value;
				logger::info("flag {} = {}", k, value);
			}
		}
		if (a_notifyQuests && !before.empty()) Quests::FlagsChanged();
		return before;
	}

	std::string LastChoice(const std::string& a_script)
	{
		const auto story = Story(a_script);
		std::scoped_lock l(g_lock);
		const auto it = g_choices.find(story);
		return it == g_choices.end() ? std::string() : it->second;
	}

	void SetLastChoice(const std::string& a_script, const std::string& a_choice)
	{
		const auto story = Story(a_script);
		std::scoped_lock l(g_lock);
		g_choices[story] = a_choice;
	}

	void SendEvent(const std::string& a_name, const std::string& a_str, float a_num)
	{
		const auto src = SKSE::GetModCallbackEventSource();
		if (!src) return;
		SKSE::ModCallbackEvent ev{ RE::BSFixedString(a_name), RE::BSFixedString(a_str), a_num, nullptr };
		src->SendEvent(&ev);
		logger::info("ModEvent {} ({}, {})", a_name, a_str, a_num);
	}

	std::string NewRunId()
	{
		// A co-save can roll back across game processes. Give each process its own prefix, and
		// keep the counter's high-water mark across loads within the process.
		static const auto session = [] {
			std::random_device entropy;
			return fmt::format("{:08x}{:08x}{:08x}{:08x}", entropy(), entropy(), entropy(), entropy());
		}();
		std::scoped_lock l(g_lock);
		return g_runSequence.Next(session);
	}

	void SendRunStart(const std::string& a_script, const std::string& a_run)
	{
		SendEvent("OSV_ScriptStart", a_script, 0.0f);
		SendEvent("OSV_ScriptRunStart", RunResult::Identity(a_run, a_script).dump(), 0.0f);
	}

	void SendRunEnd(const std::string& a_script, const std::string& a_run, float a_num, bool a_legacy)
	{
		if (a_legacy) SendEvent("OSV_ScriptEnd", a_script, a_num);
		SendEvent("OSV_ScriptRunEnd", RunResult::Identity(a_run, a_script).dump(), a_num);
	}

	void CaptureDroppedRun(const std::string& a_script, const std::string& a_run)
	{
		g_droppedRuns.Capture(a_run, a_script);
	}

	void FlushDroppedRuns(bool a_notify)
	{
		const auto dropped = g_droppedRuns.Take();
		if (a_notify)
			for (const auto& [run, script] : dropped) SendRunEnd(script, run, -2.0f, false);
	}

	void RegisterSerialization()
	{
		const auto s = SKSE::GetSerializationInterface();
		if (!s) return;
		s->SetUniqueID(kUid);
		s->SetSaveCallback(Save);
		s->SetLoadCallback(Load);
		s->SetRevertCallback(Revert);
	}
}
