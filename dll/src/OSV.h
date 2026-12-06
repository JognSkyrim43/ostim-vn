#pragma once

namespace OSV
{
	// The API version for story packs and Papyrus (docs/api.md section 1): an integer that grows only when the script
	// format, the Papyrus API or the ModEvents gain something packs depend on. Never reused or lowered. A pack.json
	// "api" above it turns the pack off (Scripts.cpp). Papyrus GetApiVersion(), /api/info "api", the load log line.
	inline constexpr int kApiVersion = 3;

	// Settings.cpp. One source of truth: SKSE/Plugins/OStimVN.ini, then the MCM's files on top (MCM wins):
	// Data/MCM/Config/OStimVN/settings.ini (defaults), Data/MCM/Settings/OStimVN.ini (the player's values, MCM Helper).
	// Changed on the game thread only (the MCM's natives and the page's op queue there); cursorKey is read by the input hook.
	struct Settings
	{
		bool          enabled = true;       // show the overlay when the player's OStim scene starts
		bool          showAll = false;      // Show = all: every player scene gets the overlay; api (default): only threads started through OStim VN
		bool          cursor = true;        // take UI mode (no pause) while shown, so the page takes clicks
		std::atomic<std::uint32_t> cursorKey{ 56 };   // toggles the cursor while the overlay shows (SKSE key code: keyboard 1-255,
		                                              // mouse 256-265, gamepad 266-281); 0 = none. Default Left Alt, like OStim Prism
		std::uint32_t pollMs = 500;         // state refresh while a scene runs (speed, excitement, auto mode)
		std::string   page = "OStimVN/index.html";
		std::string   logLevel = "info";
		std::uint32_t webPort = 8790;       // the local web server (127.0.0.1 only): the Characters page and its API; 0 = off
		bool          followMe = true;
		// watch stories (NPC-only scenes the player watches, docs/api.md section 12): which camera films them:
		// 0 auto (Cinematic OStim Camera when installed, else OStim's own scene camera), 1 Cinematic OStim Camera only,
		// 2 OStim's scene camera (its free camera / Improved Camera / FOV settings), 3 the player's own view
		int           watchCamera = 0;
		std::uint32_t watchDistance = 3000;   // a watch story ends as "left" when the player is this far (game units) from the scene
		bool          devCommands = false;  // [Dev] Commands = 1: OSVTest and the VN automation hooks (Test.cpp)
	};
	Settings&   GetSettings();
	void        LoadSettings();
	std::string GameRelative(const std::string& a_rel);   // absolute path under the game folder (VFS-visible)
	// the overlay's own settings (the page's Settings panel = the MCM's "Overlay" page): { portraits, psize, size: "s"|"m"|"l",
	// textBg, labels: null (first scenes) | true | false, lang: "auto" | code, starts, cursorKey, cursorKeyName }. Any thread.
	json        PageSettings();
	// the page changed some (op "settings"): kept, then saved where the MCM reads them (MCM Helper's
	// SetModSetting* when it and our MCM are installed, else Data/MCM/Settings/OStimVN.ini directly). Game thread.
	bool        SetPageSettings(const json& a_patch, std::string& a_err);
	void        ReloadSettings(const char* a_why);                              // read every file again, tell the page. Game thread
	bool        ApplyMcmSetting(const std::string& a_id, const std::string& a_value);   // "iTextSize:Overlay", "2": true when it changed. Game thread
	std::string KeyName(std::uint32_t a_code);                                 // "Left Alt", "Mouse 4", "Gamepad Y", "key 0x2A"

	// MCM (Mcm.cpp): the natives the MCM script (mcm/Source/Scripts/OStimVN_MCM.psc) calls.
	namespace Mcm
	{
		void Register();   // at plugin load
	}

	// Magelight view: created hidden at kDataLoaded, shown while the player's OStim scene runs.
	namespace View
	{
		void Init();
		void RegisterInput();
		bool Show(const char* a_why);
		void Hide(const char* a_why);
		bool Shown();
		bool Ready();   // Magelight is there and the view exists
		void SetCursor(bool a_on, const char* a_why);
		void SetOStimUi(bool a_ostim, const char* a_why);   // OStim's own UI (Prism) or this overlay: closes / opens OStimVNMenu
		bool Owns();                                         // shown, and not switched to OStim's own UI (the cursor key acts)
		bool CursorOn();
		void Send(const std::string& a_json);                          // osv_event(json): {type, data}
		void Reply(std::uint64_t a_id, bool a_ok, const json& a_data);  // osv_reply(json): {id, ok, data | error}
	}

	// The player's camera across OStim's furniture moves (Camera.cpp): OStim's ChangeFurniture restarts its scene camera,
	// which drops the third-person zoom to the player's head; the view before the move is put back for a few seconds.
	namespace Camera
	{
		// Watch stories (the thread holds only NPCs): OStim's scene camera, the cinematic camera and the player's scene
		// UI belong to player threads, so OStim VN gives the NPC thread the same camera. All on the game thread.
		//  - Cinematic OStim Camera installed (and WatchCamera auto / cinematic): its own Watch path, the one the Watch key
		//    uses (CinematicOStimCamera.WatchToggle), checked with WatchedScene until it films this thread.
		//  - else OStim's own scene mode, as its Thread does for the player (Improved Camera's forced third person, or its
		//    free camera when OStim's MCM says so, its FOV), put back by WatchEnd.
		void WatchBegin(std::uint32_t a_thread);
		// Join restores the watch camera before migration. PlayerScene hands off to a scene that already owns the camera.
		enum class WatchExit { Restore, Join, PlayerScene };
		void WatchEnd(const char* a_why, WatchExit a_exit = WatchExit::Restore);
		void RestoreHandedOffSettings();       // after the incoming player scene releases the camera, even with no overlay
		void RestoreAfterPlayerScene(std::function<bool()> a_isStillIdle);   // give a migrating player thread time to restart
		// the player's scene started after a join: when the cinematic camera filmed the watch, it films this one too
		void AfterJoin(RE::Actor* a_partner);
		std::string WatchState();              // "none" | "cinematic" | "ostim": what films the watch now (logs, the dev tests)
		void Init();                           // kDataLoaded: the ostim_furniturechanged sink
		void Tick(std::uint32_t a_thread);     // each poll tick of the player's scene (game thread): read the camera
		void SceneEnd();                       // the scene ended or a game loads
	}

	// OStim NG mod API (Thread + Scene interfaces). Game thread only, except Init.
	namespace Scene
	{
		void Init();                       // kPostLoad: request the APIs, register the event callback
		bool Available();
		bool Active();                     // the player's thread runs
		std::uint64_t Epoch();             // identity of the current scene for queued page requests
		json State();                      // the page's snapshot (see view/js/app.js)
		void Push(const char* a_why, bool a_force);
		bool Navigate(const std::string& a_sceneId, std::string& a_err);
		bool Jump(const std::string& a_sceneId, std::string& a_err);      // straight to any scene (no transition)
		bool SetSpeed(std::int32_t a_speed, std::string& a_err);
		bool SetAuto(bool a_on, std::string& a_err);
		bool Clothes(const json& a_list, std::string& a_err);   // a beat's undress / dress: [{ formId, dress, mask }] (OActor)
		bool ActorOps(const json& a_list, std::string& a_err);  // faces, excitement, climax, equip objects, moans: [{ formId, act, value }] (OActor)
		bool PlaySequence(const std::string& a_id, std::string& a_err);   // a beat's sequence (OThread.PlaySequence)
		bool StopSequence(std::function<void()> a_done, std::string& a_err);
		bool Stop(std::string& a_err);
		void OnPreLoad();
		void SaveWatchPoses(SKSE::SerializationInterface* a_intfc, std::uint32_t a_type);
		void LoadWatchPoses(SKSE::SerializationInterface* a_intfc, std::uint32_t a_version, std::uint32_t a_length);
		void RevertWatchPoses();
		void RestoreWatchPoses();
		bool IntendedSexOnly();                           // OStim's MCM setting: actors only take slots of their own sex
		// the actor's sex as OStim fills slots (Trait/Condition.cpp ActorCondition::create): 'M', 'F', or 'B' (both: a
		// female with a schlong while OStim's "futa uses male role" is on). In the running player thread from OStim's own
		// ActorData (hasSchlong), else mirrored from OStim's settings and factions (SoS / TNG). Game thread.
		char SlotSex(RE::Actor* a_actor);
		bool SceneExists(const std::string& a_sceneId);   // OStim knows that scene (its pack is installed); true without OStim
		std::string SceneSpelling(const std::string& a_sceneId);   // OStim's own spelling of a scene id it knows (any case asked), else ""
		// OStim's own answer (its plugin interface: ThreadBuilder::setStartingNodeSafe, Node::fulfilledBy): do these actors,
		// in this order, fulfil the scene (types, sexes as its settings say, actor requirements)? nullopt when OStim can't be
		// asked (interface older than 7.5.1, unknown scene, an actor not eligible). OStim drops a start scene that fails it.
		std::optional<bool> FulfilsStart(const std::vector<RE::Actor*>& a_actors, const std::string& a_sceneId);
		std::string SceneName(const std::string& a_sceneId);   // OStim's localized scene name; "" when unknown or without OStim (any thread)
		bool InAnyThread(RE::Actor* a_actor);             // the actor is in an OStim thread (any, not only the player's)
		bool PlayerThreadRunning();                       // OStim runs a player thread (ours or not)
		std::vector<RE::Actor*> Actors();                 // the running thread's actors, in OStim's position order
		std::string CurrentScript();
		std::string PlayingScript();                // Director has started and has not ended it (game thread)
		void StoryStarted(const std::string& a_script, std::uint64_t a_epoch);
		void StoryEnded(const std::string& a_script, std::uint64_t a_epoch, const std::string& a_beat, bool a_completed);
		bool CheckRequirements(const std::string& a_script, const json& a_list, json& a_result, std::string& a_err);
		// The returned run ID travels with the OStim builder and identifies this pending request.
		std::string SetPendingScript(const std::string& a_script, const std::string& a_questRun);
		void ClearPendingScript(const std::string& a_run);
		bool Play(const std::string& a_script, std::string& a_err);      // the running thread plays it (the page's Play button)
		// a story reached an end beat with `then` (docs/api.md section 5, "Then"): the same thread moves to that furniture
		// (OStim's ChangeFurniture, via Papyrus OStimVN.ChainMove) and plays the next story, else its fallback, else stops
		bool Chain(const std::string& a_script, const std::string& a_beat, std::string& a_err);

		// ---- watch stories (docs/api.md section 12): the thread holds only NPCs and the player watches
		// OStimVN.StartScript built and started the NPC thread (OThreadBuilder.Start answers its id at once); OStim sends its ModAPI
		// events for player threads only, so the DLL binds the story here and follows the thread through OStim's mod events
		// (ostim_thread_scenechanged / ostim_thread_end) and the poll. Papyrus BindWatch. Any thread (queued onto the game thread).
		void BindWatch(std::uint32_t a_thread, const std::string& a_run);
		bool Watching();                                  // a watch story's thread is the running one
		void WatchEndBeat(const std::string& a_script, std::uint64_t a_epoch, const std::string& a_beat);   // the page is on an end beat
		// the watcher walks away (page op "leave"): the story is over, the overlay and camera go, the NPCs carry on
		bool Leave(std::string& a_err);
		// the watcher steps in (page op "join", after an end beat with then.join): the player is added to the thread (OStim's
		// MigrateThread), the next story binds on the new player thread
		void Join(const std::string& a_script, const std::string& a_beat, std::function<void(std::string)> a_done);
	}

	// Script packs, cast binding, `requires`, `setup`, flags in the SKSE co-save, ModEvents (Scripts.cpp, docs/api.md).
	namespace Scripts
	{
		void        Load();                         // kDataLoaded: Data/OStimVN/scripts/<pack>/*.json
		// Canonical pack spelling, or the original input if no loaded id matches.
		std::string CanonicalId(const std::string& a_id);
		std::string CanonicalBeat(const std::string& a_script, const std::string& a_beat);
		json        All();                          // { id: script (+ "pack") }
		json        PortraitStories();              // { portrait pack id: first linking story pack's name }
		std::vector<std::string> NewerApiPacks();   // packs left out: their pack.json "api" is above kApiVersion
		json        CheckRequirements(const std::string& a_script, const json& a_list, const std::map<std::string, RE::Actor*>& a_roles);
		json        Get(const std::string& a_id);   // null when unknown
		std::string Status(const std::string& a_id);   // exact script's actor-independent animation status
		void        Reload();                       // Load again (the MCM's "Reload stories"), then fallbacks, pairings, the page. Game thread
		bool        ResolveFallbacks();             // first game load: beats with a missing scene take their `fallback`; true when done now
		bool        CheckPairings();                // the pairing slot check, once Scenes::Ready() and a game has loaded; true when done now
		bool        HasPairings();                  // a script has a `pairing` (the scene files are needed)
		// the scene a script's thread starts in (Papyrus StartScript sets it): its start beat's scene; when that beat has
		// none, the story's first scene (the beat with the first scene file, else the first beat in file order with a scene)
		std::string StartScene(const std::string& a_id);
		std::vector<std::string> Triggers(const json& a_script);   // default ["manual"]
		bool        Bind(const json& a_script, const std::vector<RE::Actor*>& a_actors, std::map<std::string, RE::Actor*>& a_out);

		// Pairing versions (docs/versions.md): a story is its main script plus the scripts whose `versionOf` names it.
		std::string Story(const std::string& a_id);                  // the main script's id of a version (a_id itself otherwise)
		std::vector<std::string> Versions(const std::string& a_id);  // a story's scripts, main first, then file order
		struct Pick
		{
			std::string             id;       // the version that plays ("" when none can)
			std::vector<RE::Actor*> actors;   // the actors in OStim slot order for it
			std::string             why;      // "" or the reason key (CheckScript)
			std::map<std::string, RE::Actor*> roles;   // the cast bound to the actors (once, on the order they were given in)
		};
		// Choose the version of a story for these actors: the first version (main first, file order; each tried in full
		// before the next) whose cast binds, whose `pairing` and start scene the actors fit, and whose requirements pass.
		// a_newThread: the actors are about to start a new thread (Papyrus CheckScript / StartScript): "busy" applies, and
		// they are put in OStim VN's order (Arrange: dom seating, then positions, then the order given; OStim's own check
		// of the start scene). In a running scene the slot order is OStim's. A version id chooses only that version.
		// a_roles: a binding made before (StartScript's, carried to the thread start) instead of binding again.
		// a_except: versions left out (OStimVN.psc tries the next one when one's furniture is missing).
		Pick        Choose(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, bool a_newThread,
				   const std::map<std::string, RE::Actor*>* a_roles = nullptr, const std::set<std::string>* a_except = nullptr);
		// Arrange the next candidate version's cast before OStim applies its migration sort.
		Pick ArrangeJoin(const std::string& a_id, const std::vector<RE::Actor*>& a_actors,
			const std::map<std::string, RE::Actor*>& a_roles, const std::set<std::string>& a_tried);
		// Check one candidate against OStim's predicted or actual slot order.
		Pick CheckJoinVersion(const std::string& a_version, const std::vector<RE::Actor*>& a_actors,
			const std::map<std::string, RE::Actor*>* a_roles = nullptr);
		// the last Choose for a new thread that picked this version (OrderActors): its actors and roles, or nullopt
		std::optional<Pick> LastPick(const std::string& a_version);
		// the cast bound to the actors in their order (a dev test, or a thread without a carried binding)
		std::map<std::string, RE::Actor*> Roles(const std::string& a_id, const std::vector<RE::Actor*>& a_actors);
		// "" or the failing requirement's key (Choose(...).why)
		std::string Check(const std::string& a_id, const std::vector<RE::Actor*>& a_actors, bool a_newThread = false);
		std::string CheckVersion(const std::string& a_versionId, const std::vector<RE::Actor*>& a_actors);   // that version only, slots as they are
		Pick        AutoFor(const std::string& a_sceneId, const std::vector<RE::Actor*>& a_actors);   // best `trigger: scene` version (id "" = none)
		json        Offers(const std::vector<RE::Actor*>& a_actors);   // [{id, title}] of playable `trigger: manual` stories
		bool        TestOnly(const json& a_script);                     // trigger "test" only: OSVTest / OSVCall start it
		bool        IsWatch(const std::string& a_id);                   // "watch": true (a version has its main script's): the thread holds only NPCs
		void        AllowTest();                                        // OSVCall: the next few seconds may start `trigger: test` scripts
		bool        TestAllowed();
		std::vector<RE::Actor*> Order(const std::string& a_id, const std::vector<RE::Actor*>& a_actors);      // Choose(..., true).actors
		std::vector<RE::Actor*> Dominant(const std::string& a_id, const std::vector<RE::Actor*>& a_actors);   // setup.dominant
		json        Setup(const std::string& a_id);
		std::vector<RE::Actor*> NearbyCharacters(const std::vector<std::string>& a_ids, float a_radius);
		std::int32_t GetFlag(const std::string& a_key);
		void        SetFlag(const std::string& a_key, std::int32_t a_value);
		json        ApplySets(const json& a_sets, bool a_notifyQuests = true);   // returns { key: old }; false if the caller refreshes gates
		std::string LastChoice(const std::string& a_script);   // per story (a version's id counts as its story's)
		void        SetLastChoice(const std::string& a_script, const std::string& a_choice);
		void        SendEvent(const std::string& a_name, const std::string& a_str, float a_num);   // SKSE ModEvent
		std::string NewRunId();
		void        SendRunStart(const std::string& a_script, const std::string& a_run);
		void        SendRunEnd(const std::string& a_script, const std::string& a_run, float a_num, bool a_legacy = true);
		void        CaptureDroppedRun(const std::string& a_script, const std::string& a_run);
		void        FlushDroppedRuns(bool a_notify);
		void        RegisterSerialization();         // at plugin load
	}

	// Quests made in the Studio's quest editor (Quests.cpp, docs/quests.md): a pack's quests.json and the light plugin
	// exported from it. The plugin's dialogue lines start stories, story ends set quest stages and flags, objectives follow
	// the stages, and flag conditions reach the dialogue through a global per start. No Papyrus of the story mod's own.
	namespace Quests
	{
		void Load();                                                        // at the end of Scripts::Load: every pack's quests.json
		void Register();                                                    // kDataLoaded: the dialogue, magic effect (prompts), quest stage and quest start events
		void OnPreLoad();                                                   // invalidate event requests before changing saves
		void OnGameLoaded();                                                // kPostLoadGame / kNewGame: the quests' perks, gates and objectives in step
		void FlagsChanged();                                                // any thread: the gates follow the flags (a task)
		std::string ResolveNearbyId(const std::string& a_id);                // Papyrus: expand a "pack:npc" key to its base ID
		bool FireQuestEvent(const std::string& a_pack, const std::string& a_event);   // queue a named Papyrus event
		bool BindRun(const std::string& a_run, std::uint64_t a_epoch, const std::string& a_script);
		bool SelectRunScript(const std::string& a_run, const std::string& a_script);
		bool CanStartRun(const std::string& a_run, const std::string& a_script);
		void FailRun(const std::string& a_run, const std::string& a_known = {});
		void AbortBoundRun(std::uint64_t a_epoch);
		void EndRun(std::uint64_t a_epoch, const std::string& a_run, const std::string& a_script, const std::string& a_beat, bool a_completed);
		void OnMenu(std::uint64_t a_token, const std::string& a_story);    // the page's story menu: the player picked a story ("" = closed). Game thread
		void CancelMenu(const char* a_why);                                 // UI mode ended under an open story menu: close it, nothing plays. Game thread
		bool QueueTestRefusal(std::string a_text);                          // dev console only, through the regular refusal queue
	}

	// A quest start's Transform effect (Transform.cpp, docs/quests.md): an actor turns into another form with a race
	// change (Farkas into a werewolf), remembered in the co-save, and turns back after their next story, on a Turn back
	// effect, or on load when the save was made during that story. Game thread, except the serialization callbacks.
	namespace Transform
	{
		// a_into: "werewolf" or "<plugin>|<race id>"; a_requires: { quests, globals, property }. false + a_why when refused
		bool Turn(RE::Actor* a_actor, const std::string& a_into, bool a_back, const json& a_requires, std::string& a_why);
		// Turn once the actor is out of their OStim scene (a story's end comes while its scene closes); tells the player
		// when it is refused
		void TurnSoon(RE::ActorHandle a_actor, const std::string& a_into, bool a_back, const json& a_requires);
		bool TurnBack(RE::Actor* a_actor, const char* a_why);   // false when the actor isn't in another form
		void StoryStarted(RE::Actor* a_actor);                  // a story with the actor starts (a turn back may wait for its end)
		void StoryEnded(RE::Actor* a_actor);                    // it ended (any way): turn back when that was asked
		bool IsTurned(RE::Actor* a_actor);
		void Register();                                        // kDataLoaded: TESSwitchRaceCompleteEvent
		void OnPreLoad();                                       // invalidate delayed transformations in the old game
		void OnGameLoaded();                                    // restore actors saved before the switch or during a story that turns them back
		void Save(SKSE::SerializationInterface* a_intfc, std::uint32_t a_type, std::uint32_t a_version);
		void Load(SKSE::SerializationInterface* a_intfc);       // the record's data (Scripts.cpp reads the record header)
		void Revert();
	}

	// Papyrus: script OStimVN (dll/papyrus/OStimVN.psc).
	namespace Papyrus
	{
		void Register();
	}

	// Characters: the game's NPCs (every loaded plugin, modded ones included), the actors near the player, and their
	// portraits. A character's id is "<plugin>|<local form id, 6 hex>" of its base NPC (it survives load-order changes);
	// the main character is "player".
	// Portraits come in packs: Data/OStimVN/portraits/<pack>/pack.json + <plugin>/<form id>/<emotion>.png (or player/).
	// MO2 mods ship packs as their own folders; the player's uploads go to editable packs ("user" = "My portraits").
	// Settings: Data/SKSE/Plugins/OStimVN/portraits.json { characters: { id: { hidden, facing, scale, pack } },
	// packOrder, disabled }. Thread-safe: game data is read on the game thread.
	namespace Characters
	{
		std::string IdOf(RE::Actor* a_actor);                  // game thread
		json        Search(const std::string& a_query, std::size_t a_limit);
		json        Nearby(float a_radius);
		json        Packs();                                   // [{ id, name, author, version, description, facing, scale, editable, characters }]
		json        Portraits(const std::string& a_id);       // [{ pack, name, editable, facing, scale, images: { emotion: url } }]
		json        PortraitSettings(bool a_includeStory);
		bool        SetPortraitSettings(const std::string& a_id, const json& a_settings, std::string& a_err);
		bool        SetPackSettings(const json& a_settings, std::string& a_err);   // { packOrder, disabled }
		std::string CreatePack(const std::string& a_name, std::string& a_err);    // an editable pack; returns its id
		bool        SavePortrait(const std::string& a_pack, const std::string& a_id, const std::string& a_emotion, const std::string& a_png, std::string& a_err);
		bool        DeletePortrait(const std::string& a_pack, const std::string& a_id, const std::string& a_emotion, std::string& a_err);
		std::filesystem::path PortraitRoot();
	}

	// OStim's scene files (Scenes.cpp): GET /api/scenes. Read once (Preload's thread, or the first All()), cached; thread-safe.
	namespace Scenes
	{
		json All();     // [{ id, name, pack, actors: [{ intendedSex, type }], navigations, destination, furniture, length, speeds }]; blocks until read
		void Preload(std::function<void()> a_done);   // read them on a background thread; a_done runs there afterwards
		bool Ready();   // read (All() returns at once)
		// the scene's moves from the scene files: [{ sceneId, dest, label, transition }], as OStim's navigation list gives them for a
		// player thread. A watch thread's own list is the player UI's (OStim NG ModAPI GetNavigationOptions), so the page uses this.
		json Moves(const std::string& a_sceneId);
		bool IsTransition(const std::string& a_sceneId);
		// the scene's slot types (lower case, "npc" by default) in slot order; nullopt until read, or for a scene without a file
		std::optional<std::vector<std::string>> SlotTypes(const std::string& a_sceneId);
		// the scene's furniture type in lower case ("" = none, "bed", ...); nullopt until the files are read or for an unknown id
		std::optional<std::string> FurnitureOf(const std::string& a_sceneId);
		// OStim's FurnitureType::isChildOf: a_type is a_of or one of its subtypes ("" = "none"; "bed" is a child of "none")
		bool FurnitureChildOf(std::string a_type, const std::string& a_of);

		// OStim's actor types (docs/versions.md section 3), from its "actor properties" files: read once (PreloadActorTypes
		// at kDataLoaded, on a background thread; or the first caller). GET /api/actor-types.
		void        PreloadActorTypes();
		json        ActorTypes();                  // the distinct types, lower case, sorted, "npc" always included. Any thread
		// the actor's type as OStim gives it (ActorPropertyTable::getActorType): the highest-level entry whose perk
		// conditions are true on the actor; "" when none ("npc" by the ActorTypeNPC keyword if no file gives "npc"). Game thread
		std::string ActorType(RE::Actor* a_actor);
	}

	// The local web server (cpp-httplib), 127.0.0.1:<WebPort>: the page files, the portraits and /api/*.
	namespace Web
	{
		void        Start();        // kDataLoaded
		std::string Base();         // "http://127.0.0.1:<port>", or "" when off
		bool        OpenInBrowser(const std::string& a_path);   // the page at <base><path> in the player's default browser
	}

	// Dev tests: the console command OSVTest starts a managed test scene (Test.cpp; the test script is scripts/ostimvn/osvdev-basic.json, ids "osvdev-...").
	namespace Test
	{
		void Register();   // kDataLoaded
		void PageResult(const json& a_args);
	}

	// Page calls: osv_call({id, op, args}) -> game thread -> Handle -> osv_reply.
	namespace Dispatcher
	{
		void Handle(const std::string& a_text);
	}
}
