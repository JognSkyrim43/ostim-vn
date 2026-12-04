// The OStim VN Studio MCP tools over files on disk: the shared tool code (view/dev/studio/js/mcp/tools.js, the same
// code the Studio page runs for the app's live MCP) with this folder's Node host (data.js).
"use strict";
const path = require("path");
const D = require("./data.js");
const MCP = path.join(D.ROOT, "view", "dev", "studio", "js", "mcp");
const { guideText } = require(path.join(MCP, "guide.js"));
const installQuestTools = require(path.join(MCP, "quest-tools.js"));

module.exports = require(path.join(MCP, "tools.js"))(D, { guideText, installQuestTools });
module.exports.guideText = guideText;
