#!/usr/bin/env node
// Lumo Code status line: the active Honey mode, or nothing.
"use strict";

const mode = require("./lumo-state.js").activeMode();
if (mode) process.stdout.write("🍯 honey:" + mode);
