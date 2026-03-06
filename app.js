/**
 * FORGE IDE — app.js
 * Zero-server offline code editor.
 * Runtimes: Python (Pyodide WASM) · Node.js (WebContainer)
 * Features: Multi-tab · Persistent interactive shell · Resizable panels ·
 *           Syntax highlighting · Autocomplete · Code folding · Find/Replace
 */

import { WebContainer } from 'https://cdn.jsdelivr.net/npm/@webcontainer/api/+esm';

// ─────────────────────────────────────────────
// DOM refs
// ─────────────────────────────────────────────
const $ = id => document.getElementById(id);

const UI = {
    newFileBtn:      $('new-file-btn'),
    newFileBtn2:     $('new-file-btn2'),
    saveBtn:         $('save-btn'),
    runBtn:          $('run-btn'),
    runtimeSel:      $('runtime-selector'),
    themeSel:        $('theme-selector'),
    tabs:            $('editor-tabs'),
    editorMount:     $('editor-mount'),
    noFile:          $('no-file'),
    fileTree:        $('file-tree'),
    termOutput:      $('terminal-output'),
    termPanel:       $('term-panel'),
    termToggleBtn:   $('term-toggle-btn'),
    clearTermBtn:    $('clear-term-btn'),
    netDot:          $('network-status'),
    netText:         $('network-text'),
    shortcutsBtn:    $('shortcuts-btn'),
    shortcutsModal:  $('shortcuts-modal'),
    closeShortcuts:  $('close-shortcuts-btn'),
    plotModal:       $('plot-modal'),
    closePlot:       $('close-plot-btn'),
    plotImage:       $('plot-image'),
    sidebar:         $('sidebar'),
    sidebarDrag:     $('sidebar-drag'),
    panelDrag:       $('panel-drag'),
    sbLang:          $('sb-lang'),
    sbRuntime:       $('sb-runtime'),
    sbCursor:        $('sb-cursor'),
    sbSel:           $('sb-sel'),
    sbLines:         $('sb-lines'),
    fontIncBtn:      $('font-inc-btn'),
    fontDecBtn:      $('font-dec-btn'),
    loadOverlay:     $('loading-overlay'),
    loadMsg:         $('load-msg'),
    saveToast:       $('save-toast'),
    nfNew:           $('nf-new'),
};

// ─────────────────────────────────────────────
// State
// ─────────────────────────────────────────────
let editor       = null;   // CodeMirror instance
let xterm        = null;   // xterm.js instance
let fitAddon     = null;
let pyodide      = null;
let wc           = null;   // WebContainer (singleton)
let wcBootPromise = null;  // Ensures WebContainer.boot() is called at most ONCE

let openTabs    = [];
let currentFile = null;
let fileList    = [];
let db          = null;
let dirtyFiles  = new Set();  // tracks unsaved files
let fontSize    = 13.5;        // CodeMirror font size in px

// Persistent shell state
let shellWriter  = null;
let shellSub     = null;
let shellActive  = false;
let lastTermError = '';   // Last terminal error — used by AI "Fix Error"

// ─────────────────────────────────────────────
// NVIDIA NIM constants (used by both AI terminal explainer
// and the AI chat panel — defined here so they're available
// throughout the entire file)
// ─────────────────────────────────────────────
const NVIDIA_BASE     = 'https://integrate.api.nvidia.com/v1';
const NVIDIA_KEY_LS   = 'forge_nvidia_api_key';
const NVIDIA_MODEL_LS = 'forge_nvidia_model';

// ─────────────────────────────────────────────
// Loading overlay helpers
// ─────────────────────────────────────────────
function showLoading(msg = 'Loading…') {
    if (!UI.loadOverlay) return;
    UI.loadMsg.textContent = msg;
    UI.loadOverlay.classList.remove('hidden');
}
function hideLoading() {
    if (!UI.loadOverlay) return;
    UI.loadOverlay.classList.add('hidden');
}

// Save toast
let toastTimer = null;
function showToast(msg = 'Saved') {
    if (!UI.saveToast) return;
    UI.saveToast.querySelector('svg').nextSibling.textContent = ' ' + msg;
    UI.saveToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => UI.saveToast.classList.remove('show'), 1800);
}

// ─────────────────────────────────────────────
// Language / extension config
// ─────────────────────────────────────────────
const LANGS = {
    py  : { label: 'Python',     mode: 'python',        color: '#FFD54F', icon: 'PY' },
    js  : { label: 'JavaScript', mode: 'javascript',    color: '#F7DF1E', icon: 'JS' },
    java: { label: 'Java',       mode: 'text/x-java',   color: '#FF8A65', icon: 'JV' },
    c   : { label: 'C',          mode: 'text/x-csrc',   color: '#80D8FF', icon: 'C'  },
    txt : { label: 'Text',       mode: null,             color: '#78909C', icon: 'TX' },
};

function ext(name) { return (name.split('.').pop() || '').toLowerCase(); }
function lang(name) { return LANGS[ext(name)] || LANGS.txt; }

function fileIcon(name) {
    const l = lang(name);
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none">
        <rect x="3" y="2" width="14" height="20" rx="2" fill="${l.color}" opacity="0.12" stroke="${l.color}" stroke-width="1.1"/>
        <path d="M13 2v6h6" stroke="${l.color}" stroke-width="1.1" fill="none"/>
        <text x="10" y="16" text-anchor="middle" font-size="4.5" fill="${l.color}" font-weight="700" font-family="monospace">${l.icon.slice(0,3)}</text>
    </svg>`;
}

// ─────────────────────────────────────────────
// IndexedDB persistence
// ─────────────────────────────────────────────
const DB_NAME    = 'ForgeIDE_v1';
const DB_STORE   = 'files';

function openDB() {
    return new Promise((res, rej) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = e => e.target.result.createObjectStore(DB_STORE, { keyPath: 'name' });
        req.onsuccess  = e => { db = e.target.result; res(db); };
        req.onerror    = e => rej(e.target.error);
    });
}
function dbPut(name, content) {
    if (!db) return;
    db.transaction(DB_STORE,'readwrite').objectStore(DB_STORE).put({ name, content, ts: Date.now() });
}
function dbGet(name) {
    return new Promise(res => {
        const req = db.transaction(DB_STORE).objectStore(DB_STORE).get(name);
        req.onsuccess = () => res(req.result?.content ?? null);
        req.onerror   = () => res(null);
    });
}
function dbAll() {
    return new Promise(res => {
        const req = db.transaction(DB_STORE).objectStore(DB_STORE).getAll();
        req.onsuccess = () => res(req.result ?? []);
        req.onerror   = () => res([]);
    });
}
function dbDel(name) {
    if (!db) return;
    db.transaction(DB_STORE,'readwrite').objectStore(DB_STORE).delete(name);
}

// ─────────────────────────────────────────────
// Terminal
// ─────────────────────────────────────────────
function initTerminal() {
    xterm = new Terminal({
        fontFamily : "'JetBrains Mono', monospace",
        fontSize   : 13,
        lineHeight : 1.55,
        cursorBlink: true,
        convertEol : true,
        scrollback : 5000,
        allowTransparency: true,
        theme: {
            background   : '#000000',
            foreground   : '#CDD6F4',
            cursor       : '#55AAFF',
            cursorAccent : '#000',
            black        : '#181825', red    : '#F38BA8',
            green        : '#A6E3A1', yellow : '#F9E2AF',
            blue         : '#89B4FA', magenta: '#CBA6F7',
            cyan         : '#89DCEB', white  : '#BAC2DE',
            brightBlack  : '#585B70', brightRed    : '#F38BA8',
            brightGreen  : '#A6E3A1', brightYellow : '#F9E2AF',
            brightBlue   : '#89B4FA', brightMagenta: '#CBA6F7',
            brightCyan   : '#89DCEB', brightWhite  : '#A6ADC8',
        }
    });
    fitAddon = new FitAddon.FitAddon();
    xterm.loadAddon(fitAddon);
    xterm.open(UI.termOutput);
    setTimeout(() => fitAddon.fit(), 60);

    xterm.writeln('\x1b[34;1m ⚡ FORGE IDE — Terminal\x1b[0m');
    xterm.writeln('\x1b[90m ─────────────────────────────────────────────\x1b[0m\r\n');

    // Click on terminal body → focus
    UI.termOutput.addEventListener('click', () => xterm.focus());

    window.addEventListener('resize', () => { try { fitAddon.fit(); } catch(_){} });
    new ResizeObserver(() => { try { fitAddon.fit(); } catch(_){} }).observe(UI.termOutput);
}

function tPrint(msg, type = 'plain') {
    if (!xterm) return;
    // Capture latest error for AI "Fix Error" quick action
    if (type === 'err') lastTermError = String(msg).slice(0, 2000);
    const text = String(msg).replace(/\r?\n/g, '\r\n');
    if      (type === 'err')     xterm.write(`\r\n\x1b[31;1m${text}\x1b[0m\r\n`);
    else if (type === 'success') xterm.write(`\x1b[32m${text}\x1b[0m\r\n`);
    else if (type === 'sys')     xterm.write(`\x1b[90m${text}\x1b[0m\r\n`);
    else if (type === 'hint')    xterm.write(`\r\n\x1b[33m💡 ${text}\x1b[0m\r\n`);
    else                         xterm.write(`${text}\r\n`);
}

// ─────────────────────────────────────────────
// Error Analysis Engine
// Parses raw compiler/runtime output and returns
// a specific, actionable fix suggestion.
// ─────────────────────────────────────────────

function tHint(suggestion) {
    if (!xterm || !suggestion) return;
    // Styled hint block with border and lightbulb
    xterm.write('\r\n\x1b[33m  ┌──────────────────────────────────────────────────\x1b[0m\r\n');
    xterm.write(`\x1b[33m  │ 💡 FIX SUGGESTION\x1b[0m\r\n`);
    const words = suggestion.split(' ');
    let line = '  │  ';
    words.forEach(w => {
        if ((line + w).length > 52) {
            xterm.write(`\x1b[33m${line}\x1b[0m\r\n`);
            line = '  │  ' + w + ' ';
        } else {
            line += w + ' ';
        }
    });
    if (line.trim() !== '│') xterm.write(`\x1b[33m${line}\x1b[0m\r\n`);
    xterm.write('\x1b[33m  └──────────────────────────────────────────────────\x1b[0m\r\n');
}

function analyseError(raw, lang) {
    const s = String(raw);
    const lo = s.toLowerCase();

    // ── PYTHON ───────────────────────────────────────────────
    if (!lang || lang === 'python') {
        if (lo.includes('syntaxerror')) {
            const lineMatch = s.match(/line (\d+)/);
            const lineRef = lineMatch ? ` (line ${lineMatch[1]})` : '';
            if (lo.includes('eol while scanning')) return `Missing closing quote${lineRef}. Find the string that was opened but never closed.`;
            if (lo.includes('unexpected eof'))    return `File ended unexpectedly${lineRef}. You likely have an unclosed bracket, parenthesis, or block.`;
            return `Syntax error${lineRef} — look for a missing colon ':', closing bracket, or mismatched quote near that line.`;
        }
        if (lo.includes('indentationerror')) {
            if (lo.includes('unexpected indent')) return "Block is indented when it shouldn't be. Remove the extra leading spaces from this line.";
            return "Indentation error — Python is strict about spacing. Use 4 spaces per level consistently; never mix tabs and spaces.";
        }
        if (lo.includes('nameerror')) {
            const m = s.match(/name '(.+?)' is not defined/);
            return m
                ? `'${m[1]}' is used but never defined. Check: (1) spelling matches exactly, (2) it was assigned before this line, (3) it's in scope (not inside another function).`
                : "A variable or function is used before it was defined. Check spelling and scope.";
        }
        if (lo.includes('typeerror')) {
            if (lo.includes('unsupported operand'))  return "You're doing math or comparison between incompatible types (e.g. int + str). Convert with int(), str(), or float() first.";
            if (lo.includes('not callable'))         return "You're calling something as a function that isn't one. Check if you accidentally overwrote a function name with a value.";
            if (lo.includes('takes') && lo.includes('argument')) return "Wrong number of arguments passed to a function. Count the parameters in the function definition and match them.";
            return "Type mismatch. Convert values to compatible types with int(), str(), float(), or list() as appropriate.";
        }
        if (lo.includes('valueerror')) {
            if (lo.includes('invalid literal')) return "Tried to convert a non-numeric string to int or float. Make sure the string contains only digits before converting.";
            return "A function received an argument of the right type but an invalid value. Check what values are acceptable for that function.";
        }
        if (lo.includes('indexerror'))  return "List index out of range. Your list has fewer items than the index you used. Remember: lists start at index 0. Use len() to check the size.";
        if (lo.includes('keyerror')) {
            const m = s.match(/KeyError: (.+)/);
            return m ? `Key ${m[1]} not found in dictionary. Use dict.get(key) to return None instead of crashing, or check with 'key in dict' first.` : "Dictionary key not found. Check for typos, or use dict.get() with a default value.";
        }
        if (lo.includes('attributeerror')) {
            const m = s.match(/has no attribute '(.+?)'/);
            return m ? `'.${m[1]}' doesn't exist on this object. Check the object type with type() and verify the method/attribute spelling.` : "Object has no such attribute. Verify the method name and that the object is the type you expect.";
        }
        if (lo.includes('zerodivisionerror')) return "Division by zero. Add a check: 'if denominator != 0' before dividing.";
        if (lo.includes('recursionerror'))    return "Maximum recursion depth exceeded — infinite recursion. Make sure your recursive function has a base case that stops the recursion.";
        if (lo.includes('filenotfounderror')) return "File not found. Check the path is correct and the file exists. Use os.path.exists() to verify before opening.";
        if (lo.includes('modulenotfounderror') || lo.includes('importerror')) return "Module not found. Check the module name spelling. If it's a third-party package it may not be available in this browser environment.";
        if (lo.includes('stopiteration'))     return "Iterator exhausted. You called next() on an iterator that has no more items. Use a for loop or check with a try/except StopIteration.";
        if (lo.includes('overflowerror'))     return "Number too large for float. Use Python's arbitrary-precision integers (without float()) or the Decimal module for very large numbers.";
    }

    // ── JAVASCRIPT ───────────────────────────────────────────
    if (!lang || lang === 'javascript') {
        if (lo.includes('syntaxerror')) {
            if (lo.includes('unexpected token'))   return "Unexpected token — check for a missing comma, bracket, or semicolon near the reported line. Also check for mismatched quotes.";
            if (lo.includes('unexpected end'))     return "Unexpected end of input — you have an unclosed bracket { }, parenthesis ( ), or string quote.";
            return "JavaScript syntax error. Check for missing brackets, commas, or mismatched quotes near the reported line number.";
        }
        if (lo.includes('referenceerror')) {
            const m = s.match(/([\w$]+) is not defined/);
            return m ? `'${m[1]}' is not defined. Declare it with 'let', 'const', or 'var' before using it; or check for a spelling mistake.` : "Variable used before declaration. Add 'let' or 'const' when declaring it.";
        }
        if (lo.includes('typeerror')) {
            if (lo.includes('cannot read prop') || lo.includes('cannot read properties')) return "Trying to read a property of null or undefined. Add a null check: 'if (obj) { ... }' or use optional chaining: 'obj?.property'.";
            if (lo.includes('is not a function')) return "Calling something that is not a function. Check: (1) you didn't overwrite the function name, (2) the method exists on the object, (3) you're calling it correctly.";
            if (lo.includes('is not iterable'))  return "Trying to loop over something that is not iterable (null, undefined, or a plain number/boolean). Make sure it's an array or iterable first.";
            return "Type error — you're using a value in a way its type doesn't support. Check the types of your variables with typeof or console.log.";
        }
        if (lo.includes('rangeerror')) {
            if (lo.includes('maximum call stack')) return "Stack overflow — infinite recursion. Ensure your recursive function has a base case that terminates the recursion.";
            if (lo.includes('invalid array'))     return "Invalid array length. Array size must be a non-negative integer less than 2^32.";
            return "RangeError — a value is outside the allowed range (e.g. array index, recursion depth, or numeric limit).";
        }
        if (lo.includes('cannot set prop') || lo.includes('cannot set properties')) return "Trying to assign a property on null or undefined. Make sure the object is initialized before setting its properties.";
        if (lo.includes('module') && lo.includes('not found')) return "Module not found. Check the file path and name for typos, or run 'npm install' if it's a package dependency.";
    }

    // ── JAVA ─────────────────────────────────────────────────
    if (!lang || lang === 'java') {
        if (lo.includes("';' expected") || lo.includes("expected ';'")) {
            const m = s.match(/:([0-9]+):/);
            return `Missing semicolon${m ? ' at line ' + m[1] : ''}. Every Java statement must end with a semicolon ';'.`;
        }
        if (lo.includes('cannot find symbol')) {
            const sym = s.match(/symbol:\s*(?:variable|method|class)\s*(\S+)/);
            return sym
                ? `'${sym[1]}' is not defined or not in scope. Check: (1) spelling, (2) it's declared before use, (3) the right import is at the top.`
                : "Identifier not found. Check the spelling, add missing imports, or ensure the variable is declared in the correct scope.";
        }
        if (lo.includes('incompatible types')) {
            return "Type mismatch. Java is strongly typed — cast the value or convert it: e.g. (int)myDouble, Integer.parseInt(str), String.valueOf(num).";
        }
        if (lo.includes('reached end of file')) {
            return "Unexpected end of file. You have an unclosed brace '{'. Count your opening '{' and closing '}' — they must be equal.";
        }
        if (lo.includes('class') && lo.includes('public') && lo.includes('file named')) {
            const m = s.match(/named (.+\.java)/);
            return m ? `The public class name must match the filename. Rename your file to '${m[1]}', or rename the class to match your current filename.` : "The public class name must match the filename exactly (case-sensitive).";
        }
        if (lo.includes('nullpointerexception')) {
            return "NullPointerException — you're calling a method or accessing a field on a null object. Add a null check: 'if (obj != null)' before using it.";
        }
        if (lo.includes('arrayindexoutofboundsexception')) {
            const m = s.match(/index (\d+) out of bounds for length (\d+)/);
            return m
                ? `Array index ${m[1]} is out of bounds (array length is ${m[2]}). Valid indices are 0 to ${Number(m[2])-1}. Add a bounds check before accessing.`
                : "Array index out of bounds. Ensure your index is between 0 and array.length - 1.";
        }
        if (lo.includes('classcastexception'))   return "Invalid cast. You're casting an object to a type it is not. Use 'instanceof' to check the type before casting.";
        if (lo.includes('stackoverflowerror'))   return "Stack overflow — infinite recursion. Make sure your recursive method has a base case that actually terminates.";
        if (lo.includes('numberformatexception')) return "Invalid number format. The string you're converting (e.g. with Integer.parseInt) contains non-numeric characters. Validate the input first.";
        if (lo.includes('missing return'))        return "Method missing a return statement. Make sure every code path in the method returns a value of the correct type.";
        if (lo.includes('variable') && lo.includes('might not have been initialized')) return "Variable might not be initialized on all paths. Assign a default value when you declare it: e.g. 'int x = 0;'.";
        if (lo.includes('package') && lo.includes('does not exist')) return "Package not found. Check the import statement spelling. Make sure the dependency is on the classpath.";
    }

    // ── C / GCC ──────────────────────────────────────────────
    if (!lang || lang === 'c') {
        if (lo.includes("expected ';'") || lo.includes("expected ';' before")) {
            const m = s.match(/:([0-9]+):[0-9]+:/);
            return `Missing semicolon${m ? ' near line ' + m[1] : ''}. Every C statement must end with a semicolon ';'.`;
        }
        if (lo.includes('undeclared')) {
            const m = s.match(/'(.+?)' undeclared/) || s.match(/\u2018(.+?)\u2019/);
            return m ? `'${m[1]}' was used but never declared. Add a declaration at the top: e.g. 'int ${m[1]};' or include the right header file.` : "Used a variable or function before declaring it. Check the spelling and add a declaration above the usage.";
        }
        if (lo.includes('implicit declaration') || lo.includes('implicit function')) {
            const m = s.match(/function '(.+?)'/) || s.match(/\u2018(.+?)\u2019/);
            return m ? `'${m[1]}' was called without a declaration. Make sure the correct #include is at the top (e.g. #include <stdio.h> for printf, #include <math.h> for sqrt).` : "Function called without a declaration. Add the appropriate #include header at the top of your file.";
        }
        if (lo.includes('conflicting types')) {
            return "Conflicting type declarations for the same function or variable. Make sure the declaration and definition signatures match exactly.";
        }
        if (lo.includes('expected expression')) {
            const m = s.match(/:([0-9]+):[0-9]+:/);
            return `Unexpected token${m ? ' at line ' + m[1] : ''}. Check for a missing operator, mismatched bracket, or stray character on or before this line.`;
        }
        if (lo.includes('too many arguments') || lo.includes('too few arguments')) {
            return "Wrong number of arguments in a function call. Count the parameters in the function definition and match them exactly.";
        }
        if (lo.includes('undefined reference')) {
            const m = s.match(/to `(.+?)'/) || s.match(/to '(.+?)'/);
            return m ? `'${m[1]}' is declared but not defined (linker error). If it's a math function, compile with '-lm': gcc file.c -lm -o out. Otherwise, make sure the function body exists.` : "Linker error: function declared but not defined. For math functions, add '-lm' to the compile command.";
        }
        if (lo.includes('segmentation fault')) {
            return "Segmentation fault — your program accessed memory it shouldn't have. Causes: out-of-bounds array access, dereferencing a NULL or uninitialized pointer, or stack overflow from deep recursion.";
        }
        if (lo.includes('incompatible pointer') || lo.includes('initialization of')) {
            return "Pointer type mismatch. Make sure the types on both sides of the assignment match. Check your pointer declarations and cast explicitly if needed.";
        }
        if (lo.includes('control reaches end of non-void function')) {
            return "Function declared to return a value but not all code paths have a return statement. Add a return statement at the end of the function.";
        }
        if (lo.includes('comparison between pointer and integer')) {
            return "Comparing a pointer with an integer. For character comparison, make sure you're using '==' with a char literal like '\\0', not an integer directly.";
        }
    }

    // ── Fallback ─────────────────────────────────────────────
    const lineMatch = raw.toString().match(/(?:line |:)(\d+)/);
    return lineMatch
        ? `Error at line ${lineMatch[1]}. Read the message above carefully — the column number and '^' marker point to the exact location.`
        : 'Read the error message above. Look for the line number, then examine that line and the one before it for typos, missing characters, or wrong types.';
}

// ─────────────────────────────────────────────
// Editor (CodeMirror)
// ─────────────────────────────────────────────
function initEditor() {
    editor = CodeMirror(UI.editorMount, {
        value           : '',
        mode            : 'javascript',
        theme           : 'monokai',
        lineNumbers     : true,
        matchBrackets   : true,
        autoCloseBrackets: true,
        autoCloseTags   : true,
        styleActiveLine : true,
        foldGutter      : true,
        gutters         : ['CodeMirror-linenumbers', 'CodeMirror-foldgutter'],
        indentUnit      : 4,
        tabSize         : 4,
        indentWithTabs  : false,
        extraKeys: {
            'Ctrl-S'    : () => saveFile(),
            'Cmd-S'     : () => saveFile(),
            'Ctrl-Enter': () => runCode(),
            'Cmd-Enter' : () => runCode(),
            'Ctrl-Space': 'autocomplete',
            'Ctrl-/'    : 'toggleComment',
            'Cmd-/'     : 'toggleComment',
            'Ctrl-H'    : 'replace',
            'Cmd-H'     : 'replace',
            'Ctrl-F'    : 'find',
            'Cmd-F'     : 'find',
            'Ctrl-]'    : 'indentMore',
            'Ctrl-['    : 'indentLess',
            'Ctrl-W'    : () => closeCurrentTab(),
            'Cmd-W'     : () => closeCurrentTab(),
        }
    });
    editor.setSize('100%', '100%');

    // Auto-suggest while typing letters
    editor.on('keyup', (cm, e) => {
        if (!cm.state.completionActive && !e.ctrlKey && !e.metaKey && !e.altKey
            && ((e.keyCode >= 65 && e.keyCode <= 90) || e.keyCode === 190)) {
            CodeMirror.commands.autocomplete(cm, null, { completeSingle: false });
        }
    });

    // Mark dirty on change (debounced)
    let dirtyTimer;
    editor.on('change', () => {
        if (currentFile) {
            dbPut(currentFile, editor.getValue());
            clearTimeout(dirtyTimer);
            dirtyTimer = setTimeout(() => {
                if (currentFile) { dirtyFiles.add(currentFile); renderTabs(); }
            }, 600);
        }
    });
    editor.on('cursorActivity', updateStatusBar);
}

function updateStatusBar() {
    if (!editor) return;
    const cur   = editor.getCursor();
    const total = editor.lineCount();
    UI.sbCursor.textContent = `Ln ${cur.line + 1}, Col ${cur.ch + 1}`;
    UI.sbLines.textContent  = `${total} line${total !== 1 ? 's' : ''}`;
    const sel = editor.getSelection();
    UI.sbSel.textContent = sel.length > 0 ? `${sel.length} sel  ` : '';
    if (currentFile) UI.sbLang.textContent = lang(currentFile).label;
}

function setEditorTheme(t) { if (editor) editor.setOption('theme', t); }
UI.themeSel.onchange = () => setEditorTheme(UI.themeSel.value);

// Font size controls
function setFontSize(sz) {
    fontSize = Math.min(22, Math.max(10, sz));
    document.querySelectorAll('.CodeMirror').forEach(el => { el.style.fontSize = fontSize + 'px'; });
    if (editor) editor.refresh();
}
UI.fontIncBtn.onclick = () => setFontSize(fontSize + 1);
UI.fontDecBtn.onclick = () => setFontSize(fontSize - 1);

function saveFile() {
    if (!currentFile || !editor) return;
    dbPut(currentFile, editor.getValue());
    dirtyFiles.delete(currentFile);
    renderTabs();
    showToast('Saved — ' + currentFile);
}
UI.saveBtn.onclick = saveFile;

// ─────────────────────────────────────────────
// Tabs
// ─────────────────────────────────────────────
function openTab(name) {
    if (!openTabs.find(t => t.filename === name)) openTabs.push({ filename: name });
}

function closeCurrentTab() {
    if (currentFile) closeTab(currentFile);
}

function closeTab(name) {
    const i = openTabs.findIndex(t => t.filename === name);
    if (i === -1) return;
    openTabs.splice(i, 1);
    if (currentFile === name) {
        if (openTabs.length > 0) {
            openFile(openTabs[Math.min(i, openTabs.length - 1)].filename);
        } else {
            currentFile = null;
            editor.setValue('');
            editor.setOption('mode', null);
            UI.noFile.style.display = 'flex';
            updateStatusBar();
            refreshTree();
        }
    }
    renderTabs();
}

function renderTabs() {
    UI.tabs.innerHTML = '';
    if (!openTabs.length) {
        const hint = document.createElement('div');
        hint.className = 'tabbar-empty-hint';
        hint.textContent = 'No file open — Ctrl+N to create one';
        UI.tabs.appendChild(hint);
        return;
    }
    openTabs.forEach(({ filename }) => {
        const isDirty = dirtyFiles.has(filename);
        const div = document.createElement('div');
        div.className = 'tab' + (filename === currentFile ? ' active' : '');
        div.innerHTML = `
            <span class="tab-icon">${fileIcon(filename)}</span>
            <span class="tab-name" title="${filename}">${filename}</span>
            ${isDirty ? '<span class="tab-dirty" title="Unsaved changes">●</span>' : ''}
            <button class="tab-close" title="Close  Ctrl+W">×</button>`;
        div.onclick = e => { if (!e.target.classList.contains('tab-close')) openFile(filename); };
        div.querySelector('.tab-close').onclick = e => { e.stopPropagation(); closeTab(filename); };
        UI.tabs.appendChild(div);
    });
}

// ─────────────────────────────────────────────
// File system (IndexedDB + sidebar)
// ─────────────────────────────────────────────
async function refreshTree() {
    const all = await dbAll();
    fileList = all.map(f => f.name);
    UI.fileTree.innerHTML = '';
    if (!fileList.length) {
        UI.fileTree.innerHTML = '<div class="empty-state">No files yet.<br>Click + to create one.</div>';
        return;
    }
    [...fileList].sort().forEach(name => {
        const div = document.createElement('div');
        div.className = 'tree-item' + (name === currentFile ? ' active' : '');
        div.innerHTML = `
            <div class="tree-name">${fileIcon(name)}<span title="${name}">${name}</span></div>
            <button class="del-btn" title="Delete">×</button>`;
        div.onclick = () => openFile(name);
        div.querySelector('.del-btn').onclick = async e => {
            e.stopPropagation();
            if (confirm(`Delete "${name}"?`)) {
                dbDel(name);
                closeTab(name);
                if (currentFile === name) {
                    currentFile = null;
                    editor.setValue('');
                    UI.noFile.style.display = 'flex';
                }
                await refreshTree();
            }
        };
        UI.fileTree.appendChild(div);
    });
}

async function openFile(name) {
    if (currentFile && editor) dbPut(currentFile, editor.getValue());
    const content = await dbGet(name);
    currentFile = name;
    const l = lang(name);
    editor.setValue(content ?? '');
    if (l.mode) editor.setOption('mode', l.mode);
    editor.clearHistory();
    UI.noFile.style.display = 'none';
    openTab(name);
    renderTabs();
    refreshTree();
    UI.sbLang.textContent    = l.label;
    UI.sbRuntime.textContent = UI.runtimeSel.options[UI.runtimeSel.selectedIndex].text.replace(/^\S+\s*/, '');
    updateStatusBar();
    editor.focus();

    // Auto-switch runtime to match file type
    const e = ext(name);
    if      (e === 'py')   UI.runtimeSel.value = 'pyodide';
    else if (e === 'js')   UI.runtimeSel.value = 'webcontainer';
    else if (e === 'java') UI.runtimeSel.value = 'repl_jsh';
    else if (e === 'c')    UI.runtimeSel.value = 'repl_jsh';
}

const DEFAULT_CONTENT = {
    py: `# Python · FORGE IDE
# 50+ packages pre-loaded: numpy, pandas, scipy, sklearn, matplotlib,
# sympy, seaborn, networkx, statsmodels, pillow, pyyaml, regex, rich…

import numpy as np
import math

# Arrays & math
arr = np.array([1, 2, 3, 4, 5])
print("Array:", arr)
print("Mean:", np.mean(arr), "| Std:", np.std(arr))
print("sqrt(2):", math.sqrt(2))
`,
    js: `// JavaScript · Node.js
// 35+ packages pre-installed: lodash, axios, mathjs, dayjs, uuid,
// chalk, validator, joi, yaml, cheerio, ramda, date-fns…

const _ = require('lodash');
const math = require('mathjs');

// Arrays & utilities
const nums = [3, 1, 4, 1, 5, 9, 2, 6];
console.log("Sorted:", _.sortBy(nums));
console.log("Sum:", _.sum(nums));
console.log("Mean:", math.mean(nums));
console.log("Matrix det:", math.det([[1,2],[3,4]]));
`,
    java: `// Java · FORGE IDE
// Full JDK stdlib: java.util.*, java.io.*, java.math.*,
// java.util.stream.*, java.time.*, java.util.regex.*…

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Collections;
import java.math.BigInteger;

class Main {
    public static void main(String[] args) {
        // ArrayList
        ArrayList<Integer> list = new ArrayList<>();
        for (int i = 1; i <= 5; i++) list.add(i * i);
        System.out.println("Squares: " + list);
        System.out.println("Max: " + Collections.max(list));

        // HashMap
        HashMap<String, Integer> map = new HashMap<>();
        map.put("alpha", 1); map.put("beta", 2); map.put("gamma", 3);
        map.forEach((k, v) -> System.out.println(k + " = " + v));

        // BigInteger
        BigInteger fact = BigInteger.ONE;
        for (int i = 1; i <= 20; i++) fact = fact.multiply(BigInteger.valueOf(i));
        System.out.println("20! = " + fact);
    }
}
`,
    c: `// C · FORGE IDE
// Headers: stdio, stdlib, string, math, time, stdbool,
// stdint, assert, pthreads, socket, complex, and more.
// Flags: gcc -lm -lpthread -Wall

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <time.h>

// Bubble sort
void bubble_sort(int *arr, int n) {
    for (int i = 0; i < n - 1; i++)
        for (int j = 0; j < n - i - 1; j++)
            if (arr[j] > arr[j + 1]) {
                int t = arr[j]; arr[j] = arr[j+1]; arr[j+1] = t;
            }
}

int main(void) {
    printf("FORGE IDE · C\\n");
    printf("sqrt(2) = %.8f\\n", sqrt(2.0));
    printf("M_PI    = %.8f\\n", M_PI);

    int arr[] = {9, 3, 7, 1, 5, 8, 2, 4, 6};
    int n = sizeof(arr) / sizeof(arr[0]);
    bubble_sort(arr, n);
    printf("Sorted: ");
    for (int i = 0; i < n; i++) printf("%d ", arr[i]);
    printf("\\n");

    return 0;
}
`,
};


async function createFile(name) {
    if (!name || !name.trim()) return;
    name = name.trim();
    if (!fileList.includes(name)) {
        const e = ext(name);
        if (!['py','js','java','c'].includes(e)) {
            alert(`Only .py, .js, .java and .c files are supported.`);
            return;
        }
        dbPut(name, DEFAULT_CONTENT[e] ?? '');
    }
    await openFile(name);
}

function promptNewFile() {
    const name = prompt('File name (.py · .js · .java · .c):', 'main.py');
    if (name) createFile(name);
}

UI.newFileBtn.onclick  = promptNewFile;
UI.newFileBtn2.onclick = promptNewFile;

// ─────────────────────────────────────────────
// Resizable panels
// ─────────────────────────────────────────────
function initDrag() {
    // Sidebar ←→
    let dragging = false;
    UI.sidebarDrag.addEventListener('mousedown', e => {
        dragging = true;
        UI.sidebarDrag.classList.add('active');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
        if (!dragging) return;
        const rect = UI.sidebar.parentElement.getBoundingClientRect();
        const w = Math.max(120, Math.min(500, e.clientX - rect.left));
        UI.sidebar.style.width = w + 'px';
    });
    document.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        UI.sidebarDrag.classList.remove('active');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
    });

    // Editor ↕ Terminal
    let draggingV = false;
    UI.panelDrag.addEventListener('mousedown', e => {
        draggingV = true;
        UI.panelDrag.classList.add('active');
        document.body.style.cursor = 'row-resize';
        document.body.style.userSelect = 'none';
        e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
        if (!draggingV) return;
        const parent = UI.termPanel.parentElement;
        const rect   = parent.getBoundingClientRect();
        const fromBottom = rect.bottom - e.clientY;
        const h = Math.max(50, Math.min(rect.height * 0.85, fromBottom));
        UI.termPanel.style.height = h + 'px';
        try { fitAddon.fit(); } catch(_){}
    });
    document.addEventListener('mouseup', () => {
        if (!draggingV) return;
        draggingV = false;
        UI.panelDrag.classList.remove('active');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        try { fitAddon.fit(); } catch(_){}
    });
}

// ─────────────────────────────────────────────
// Terminal toggle
// ─────────────────────────────────────────────
UI.termToggleBtn.onclick = toggleTerminal;
function toggleTerminal() {
    const collapsed = UI.termPanel.classList.toggle('collapsed');
    UI.termToggleBtn.classList.toggle('flipped', collapsed);
    if (!collapsed) setTimeout(() => { try { fitAddon.fit(); } catch(_){} }, 60);
}

UI.clearTermBtn.onclick = () => {
    if (shellWriter && shellActive) shellWriter.write('clear\r');
    else xterm.clear();
};

// ─────────────────────────────────────────────
// WebContainer singleton boot
// WebContainer.boot() may only be called ONCE per page lifetime.
// All callers must use await getWC() — never WebContainer.boot() directly.
// ─────────────────────────────────────────────
async function getWC() {
    if (wc) return wc;
    if (wcBootPromise) return wcBootPromise;
    wcBootPromise = WebContainer.boot()
        .then(instance => { wc = instance; return instance; })
        .catch(err => {
            // Do NOT clear wcBootPromise — WC cannot be rebooted after a failed attempt.
            // Surface the error to all callers.
            throw err;
        });
    return wcBootPromise;
}

// ─────────────────────────────────────────────
// Persistent shell (WebContainer JSH)
// ─────────────────────────────────────────────
function detachShell() {
    if (shellSub) { shellSub.dispose(); shellSub = null; }
    shellActive = false;
}

function attachShell() {
    if (!shellWriter || shellActive) return;
    shellSub = xterm.onData(d => { if (shellWriter) shellWriter.write(d); });
    shellActive = true;
    xterm.focus();
}

async function bootShell() {
    const dot = document.querySelector('.sh-dot');
    if (dot) dot.style.opacity = '0.3';
    try {
        tPrint('Connecting to interactive shell…', 'sys');
        await getWC();
    } catch (err) {
        tPrint(`WebContainer unavailable: ${err.message}`, 'sys');
        tPrint('Tip: Serve via flask_server.py on port 8000 for COOP/COEP headers required by WebContainer. Using echo fallback.', 'sys');
        fallbackEchoTerminal();
        return;
    }
    detachShell();
    try {
        const pty = { terminal: { cols: xterm.cols, rows: xterm.rows } };
        const shell = await wc.spawn('jsh', [], pty);
        shell.output.pipeTo(new WritableStream({ write: d => xterm.write(d) }));
        shellWriter = shell.input.getWriter();
        shellSub    = xterm.onData(d => { if (shellWriter) shellWriter.write(d); });
        shellActive = true;
        if (dot) { dot.style.opacity = '1'; }
        xterm.focus();
        shell.exit.then(async () => {
            if (shellActive) { tPrint('\r\nShell exited — restarting…', 'sys'); await bootShell(); }
        }).catch(() => {});

        // ── Background Node.js package installation ────────────
        setupNodePackages();

    } catch (err) {
        tPrint(`Shell spawn failed: ${err.message}`, 'sys');
        if (dot) dot.style.opacity = '0.2';
        fallbackEchoTerminal();
    }
}

// ─────────────────────────────────────────────────────────────
// Node.js Package Installer (WebContainer)
// Pre-installs NODE_PACKAGES once; caches in localStorage.
// Version key changes whenever the package list changes so
// it auto-reinstalls when we update the list.
// ─────────────────────────────────────────────────────────────
const NODE_PKG_VERSION = 'forge_node_pkgs_v' + NODE_PACKAGES.length;

async function setupNodePackages() {
    if (!wc) return;
    // Already installed this exact package set?
    if (localStorage.getItem(NODE_PKG_VERSION)) {
        tPrint(`Node.js: ${NODE_PACKAGES.length} packages already installed. Ready.`, 'sys');
        return;
    }

    tPrint(`\nInstalling ${NODE_PACKAGES.length} Node.js packages in background…`, 'sys');
    tPrint('(You can start coding now — packages load in the background)', 'sys');

    try {
        // Write package.json into WebContainer root
        const pkgJson = {
            name: 'forge-workspace',
            version: '1.0.0',
            description: 'FORGE IDE workspace',
            dependencies: Object.fromEntries(NODE_PACKAGES.map(p => [p, '*'])),
        };
        await wc.mount({
            'package.json': { file: { contents: JSON.stringify(pkgJson, null, 2) } },
        });

        // Run npm install (silent: only show summary lines)
        const proc = await wc.spawn('npm', [
            'install',
            '--prefer-offline',
            '--no-audit',
            '--no-fund',
            '--loglevel=error',
        ]);

        let installLog = '';
        proc.output.pipeTo(new WritableStream({
            write(d) {
                installLog += d;
                // Only print error lines live
                if (d.includes('ERR!') || d.includes('error')) {
                    tPrint(d.trim(), 'sys');
                }
            },
        }));

        const code = await proc.exit;
        if (code === 0) {
            localStorage.setItem(NODE_PKG_VERSION, Date.now().toString());
            tPrint(
                `✓ Node.js packages ready: ${NODE_PACKAGES.length} packages installed.\n` +
                `  Use: require('lodash'), require('axios'), require('mathjs'), etc.`,
                'success'
            );
        } else {
            tPrint('npm install finished with warnings — some packages may be missing.', 'sys');
        }
    } catch (e) {
        tPrint(`Node.js package setup error: ${e.message}`, 'sys');
    }
}


function fallbackEchoTerminal() {
    let buf = '';
    tPrint('Echo mode active. Use Run button to execute code.', 'sys');
    xterm.write('\x1b[36m$ \x1b[0m');
    shellSub = xterm.onData(d => {
        if (d === '\r') {
            xterm.write('\r\n');
            if (buf.trim()) tPrint(`"${buf}" — not available in echo mode. Use the Run button.`, 'sys');
            buf = '';
            xterm.write('\x1b[36m$ \x1b[0m');
        } else if (d === '\x7f') {
            if (buf.length > 0) { buf = buf.slice(0, -1); xterm.write('\b \b'); }
        } else if (d >= ' ') {
            buf += d; xterm.write(d);
        }
    });
    shellActive = true;
}

// ─────────────────────────────────────────────
// Execution engines
// ─────────────────────────────────────────────
// One-time Python setup run after pyodide boots:
// - installs micropip
// - sets matplotlib non-interactive backend
// - patches plt.show() → JS modal
const PYTHON_SETUP = `
import sys, io, base64

# ── matplotlib plot capture ───────────────────────────
try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as _plt

    def _forge_show(*args, **kwargs):
        import io, base64
        buf = io.BytesIO()
        _plt.savefig(buf, format='png', bbox_inches='tight', dpi=150, facecolor='#0A0B10')
        buf.seek(0)
        data = base64.b64encode(buf.read()).decode()
        _plt.clf()
        import js
        js.window._showPlot('data:image/png;base64,' + data)

    _plt.show = _forge_show
except ImportError:
    pass  # matplotlib not loaded yet; hook applied on next import
`;

// ─────────────────────────────────────────────
// Pre-load package lists
// ─────────────────────────────────────────────

// Packages built into Pyodide's repo (load with pyodide.loadPackage)
const PYODIDE_PACKAGES = [
    // Scientific / numeric
    'numpy', 'pandas', 'matplotlib', 'scipy', 'sympy',
    // Machine learning / stats
    'scikit-learn', 'statsmodels', 'networkx',
    // Visualization
    'seaborn', 'pillow',
    // Data formats
    'beautifulsoup4', 'lxml', 'pyyaml', 'regex',
    // Utilities
    'python-dateutil', 'pytz', 'tabulate', 'tqdm',
    'packaging', 'more-itertools', 'attrs', 'typing-extensions',
    // Crypto / hashing
    'cryptography',
    // Async
    'aiohttp',
];

// Packages available on PyPI via micropip (browser-compatible wheels)
const MICROPIP_PACKAGES = [
    'rich', 'arrow', 'humanize', 'toolz', 'pydantic',
    'marshmallow', 'jsonschema', 'colorama', 'click',
    'loguru', 'httpx', 'chardet', 'tqdm',
    'python-slugify', 'nameparser', 'inflect',
    'tabulate', 'prettytable', 'termcolor',
    'Faker', 'mypy-extensions',
];

// Node.js packages to pre-install in WebContainer
const NODE_PACKAGES = [
    // Utilities
    'lodash', 'underscore', 'ramda',
    // HTTP
    'axios',
    // Date/time
    'moment', 'dayjs', 'date-fns', 'luxon',
    // Validation
    'joi', 'validator', 'yup',
    // IDs
    'uuid', 'nanoid',
    // CLI / config
    'dotenv', 'chalk', 'commander', 'minimist', 'yargs',
    // Math
    'mathjs', 'simple-statistics', 'ml-matrix',
    // Data
    'yaml', 'csv-parse', 'papaparse',
    // Web / parsing
    'cheerio', 'marked',
    // String
    'slugify', 'pluralize', 'camelcase',
    // Async helpers
    'p-queue', 'p-limit', 'async', 'bluebird',
    // Events
    'eventemitter3',
    // File system
    'glob', 'fs-extra',
    // Security
    'crypto-js',
];

// Full stdlib set — these won't be sent to micropip
const PYTHON_STDLIB = new Set([
    'os','sys','math','re','json','io','base64','random','time','pathlib',
    'collections','itertools','functools','datetime','string','urllib',
    'http','typing','abc','copy','struct','socket','ssl','email','html',
    'xml','csv','sqlite3','hashlib','hmac','secrets','uuid','enum',
    'dataclasses','contextlib','concurrent','asyncio','threading',
    'multiprocessing','subprocess','shutil','tempfile','glob','fnmatch',
    'logging','warnings','traceback','inspect','ast','dis','tokenize',
    'operator','heapq','queue','array','bisect','weakref','gc','ctypes',
    'platform','signal','errno','stat','pwd','grp','pty','tty','termios',
    'readline','rlcompleter','pprint','reprlib','textwrap','unicodedata',
    'codecs','io','decimal','fractions','statistics','cmath','numbers',
]);

async function ensurePyodide() {
    if (pyodide) return;

    // Dynamically inject pyodide.js only when first needed
    if (!window.loadPyodide) {
        showLoading('Loading Python engine… (first run only ~20s)');
        tPrint('\nLoading Python engine…', 'sys');
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.js';
            s.onload  = resolve;
            s.onerror = () => reject(new Error('Failed to load pyodide.js'));
            document.head.appendChild(s);
        });
    }

    try {
        pyodide = await window.loadPyodide({
            indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.25.0/full/'
        });
        tPrint('Python engine ready.', 'success');
        // micropip first so all installs work
        await pyodide.loadPackage('micropip');
        tPrint('micropip ready. Pre-loading packages in background…', 'success');
    } finally {
        hideLoading();
    }

    // ── Background package pre-loading ──────────────────────
    // Non-blocking: runs after control returns to caller
    (async () => {
        try {
            tPrint(`Loading ${PYODIDE_PACKAGES.length} built-in packages…`, 'sys');
            let loaded = 0;
            // Load in batches of 5 to show progress
            for (let i = 0; i < PYODIDE_PACKAGES.length; i += 5) {
                const batch = PYODIDE_PACKAGES.slice(i, i + 5);
                await pyodide.loadPackage(batch, {
                    messageCallback: () => {} // suppress noise
                }).catch(() => {}); // ignore individual failures
                loaded += batch.length;
                tPrint(
                    `  ✓ ${batch.join(', ')} (${loaded}/${PYODIDE_PACKAGES.length})`,
                    'sys'
                );
            }

            // Then micropip packages
            tPrint(`Installing ${MICROPIP_PACKAGES.length} PyPI packages via micropip…`, 'sys');
            const micropip = pyodide.pyimport('micropip');
            const results = await Promise.allSettled(
                MICROPIP_PACKAGES.map(p => micropip.install(p))
            );
            const ok  = results.filter(r => r.status === 'fulfilled').length;
            const bad = results.filter(r => r.status === 'rejected').length;

            // Apply matplotlib hook after all packages load
            try { await pyodide.runPythonAsync(PYTHON_SETUP); } catch(_) {}

            tPrint(
                `✓ Python packages ready: ${ok + PYODIDE_PACKAGES.length} loaded` +
                (bad > 0 ? `, ${bad} unavailable in browser` : '') + '.',
                'success'
            );
        } catch (e) {
            tPrint('Background package load encountered an error.', 'sys');
        }
    })();
}


// ─────────────────────────────────────────────
// AI Terminal Error Explainer
// When a runtime/compile error occurs, sends the error +
// code context to NVIDIA NIM and streams a plain-English
// explanation directly into xterm, live token by token.
// Falls back to static analyseError hint if no key set.
// ─────────────────────────────────────────────
async function aiExplainErrorInTerminal(errorText, language, code) {
    const key   = localStorage.getItem(NVIDIA_KEY_LS);
    const model = localStorage.getItem(NVIDIA_MODEL_LS) || 'meta/llama-3.3-70b-instruct';

    // ── Fallback: static rule-based hint ────────────────────
    if (!key) {
        tHint(analyseError(errorText, language));
        return;
    }

    // ── Draw header box in terminal ──────────────────────────
    xterm.write('\r\n\x1b[38;5;76;1m  ┌──────────────────────────────────────────────────\x1b[0m\r\n');
    xterm.write('\x1b[38;5;76;1m  │ \x1b[0m\x1b[38;5;76m🤖 AI EXPLANATION\x1b[0m  \x1b[90m· powered by NVIDIA NIM\x1b[0m\r\n');
    xterm.write('\x1b[38;5;76;1m  ├──────────────────────────────────────────────────\x1b[0m\r\n');
    xterm.write('\x1b[38;5;76;1m  │ \x1b[0m\x1b[90m Analyzing error…\x1b[0m\r\n');

    const systemPrompt =
        `You are a friendly coding tutor inside FORGE IDE. A ${language} program just crashed with an error.
Explain what went wrong in plain, beginner-friendly English (no jargon). Max 4 sentences.
Then give ONE concrete fix on a new line starting with "Fix:".
Do NOT use markdown, asterisks, or backticks. Plain text only.`;

    const codeSnippet = (code || '').slice(0, 1200);
    const userMsg =
        `Language: ${language}\n\nError output:\n${errorText}\n\nFull code:\n${codeSnippet}`;

    try {
        const resp = await fetch(`${NVIDIA_BASE}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${key}`,
            },
            body: JSON.stringify({
                model,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user',   content: userMsg },
                ],
                stream: true,
                max_tokens: 280,
                temperature: 0.3,
            }),
        });

        if (!resp.ok) {
            xterm.write('\x1b[38;5;76;1m  │ \x1b[0m\x1b[31m API error — falling back to static hint.\x1b[0m\r\n');
            xterm.write('\x1b[38;5;76;1m  └──────────────────────────────────────────────────\x1b[0m\r\n');
            tHint(analyseError(errorText, language));
            return;
        }

        // ── Stream tokens directly into terminal ──────────────
        const decoder = new TextDecoderStream();
        const sReader = resp.body.pipeThrough(decoder).getReader();

        // Overwrite "Analyzing…" line then start streaming content
        // Move cursor up 1 line and clear it, then write live content
        xterm.write('\x1b[1A\x1b[2K');   // up 1, erase line
        xterm.write('\x1b[38;5;76;1m  │ \x1b[0m');

        let col      = 4;      // track column for word-wrap (after "  │ ")
        const WRAP   = 50;     // wrap at column 50
        let fullText = '';
        let pending  = '';     // buffer for partial word

        function flushWord(word) {
            if (!word) return;
            // word-wrap: if adding word exceeds limit, start new line
            if (col + word.length > WRAP) {
                xterm.write('\r\n\x1b[38;5;76;1m  │ \x1b[0m');
                col = 4;
            }
            xterm.write('\x1b[97m' + word + '\x1b[0m');
            col += word.length;
        }

        let buf = '';
        while (true) {
            const { done, value } = await sReader.read();
            if (done) break;
            buf += value;
            const lines = buf.split('\n');
            buf = lines.pop();
            for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const data = line.slice(6).trim();
                if (data === '[DONE]') break;
                try {
                    const delta = JSON.parse(data).choices?.[0]?.delta?.content || '';
                    fullText += delta;
                    // Stream word-by-word for clean wrapping
                    pending += delta;
                    const parts = pending.split(/(\s+)/);
                    // Keep last element (might be partial word)
                    pending = parts.pop();
                    for (const part of parts) {
                        if (/^\s+$/.test(part)) {
                            // Whitespace: write a space (or newline if \n in AI response)
                            if (part.includes('\n')) {
                                xterm.write('\r\n\x1b[38;5;76;1m  │ \x1b[0m');
                                col = 4;
                            } else if (col > 4) {
                                xterm.write(' ');
                                col += 1;
                            }
                        } else {
                            flushWord(part);
                        }
                    }
                } catch (_) {}
            }
        }

        // Flush any remaining partial word
        if (pending.trim()) flushWord(pending.trim());

        // ── Close the box ─────────────────────────────────────
        xterm.write('\r\n\x1b[38;5;76;1m  └──────────────────────────────────────────────────\x1b[0m\r\n');

    } catch (err) {
        xterm.write('\r\n\x1b[38;5;76;1m  └──────────────────────────────────────────────────\x1b[0m\r\n');
        tHint(analyseError(errorText, language));
    }
}

async function runPython() {
    await ensurePyodide();

    const code = editor.getValue();

    // Auto-install any imported packages before running
    tPrint(`\n$ python ${currentFile}`, 'sys');
    try {
        // loadPackagesFromImports handles numpy, pandas, matplotlib, scipy, etc.
        const neededPkgs = await pyodide.loadPackagesFromImports(code, {
            messageCallback: (msg) => {
                if (msg.startsWith('Loading')) tPrint(msg, 'sys');
            }
        });
    } catch(e) {
        // Non-fatal — some custom packages may need micropip
        try {
            const micropip = pyodide.pyimport('micropip');
            // Extract top-level imports and try micropip for unknown ones
            const imports = [...code.matchAll(/^(?:import|from)\s+(\w+)/gm)].map(m => m[1]);
            // Skip stdlib AND already pre-loaded pyodide packages
            const alreadyLoaded = new Set([...PYTHON_STDLIB, ...PYODIDE_PACKAGES, ...MICROPIP_PACKAGES]);
            const toInstall = imports.filter(i => !alreadyLoaded.has(i));
            if (toInstall.length) {
                tPrint(`Installing: ${toInstall.join(', ')}…`, 'sys');
                await Promise.all(toInstall.map(p =>
                    micropip.install(p).catch(() => {}) // ignore failures silently
                ));
            }
        } catch(_) {}
    }

    // Apply setup (matplotlib hook, etc.)
    try { await pyodide.runPythonAsync(PYTHON_SETUP); } catch(_) {}

    // Mount all project files
    const all = await dbAll();
    all.forEach(f => { try { pyodide.FS.writeFile(f.name, f.content); } catch(_){} });

    pyodide.setStdout({ batched: msg => tPrint(msg) });

    // Accumulate stderr for one consolidated AI explanation at the end
    let pyStderrBuf = '';
    pyodide.setStderr({ batched: msg => {
        let clean = String(msg);
        if (clean.includes('File "<exec>"')) clean = clean.substring(clean.indexOf('  File "<exec>"'));
        tPrint(clean, 'err');
        pyStderrBuf += clean + '\n';
    }});

    try {
        await pyodide.runPythonAsync(code);
        tPrint('Exit 0', 'success');
    } catch (err) {
        const s = String(err);
        const clean = s.includes('<exec>') ? s.substring(s.indexOf('  File "<exec>"')) : s;
        tPrint(clean, 'err');
        // Use accumulated stderr + exception text as the error context
        const errorCtx = (pyStderrBuf + clean).trim();
        await aiExplainErrorInTerminal(errorCtx, 'python', code);
    }
}


async function runNode() {
    try { await getWC(); } catch (err) { tPrint(`Node.js unavailable: ${err.message}`, 'err'); return; }
    const files = {};
    const all = await dbAll();
    all.forEach(f => (files[f.name] = { file: { contents: f.content } }));
    if (currentFile) files[currentFile] = { file: { contents: editor.getValue() } };
    await wc.mount(files);
    tPrint(`\n$ node ${currentFile}`, 'sys');

    detachShell();
    const proc = await wc.spawn('node', [currentFile]);

    // Capture output text so we can run error analysis on it
    let outputBuf = '';
    proc.output.pipeTo(new WritableStream({
        write(d) {
            xterm.write(d);
            outputBuf += d;
        }
    }));

    const w   = proc.input.getWriter();
    const sub = xterm.onData(d => w.write(d));
    const exitCode = await proc.exit;
    sub.dispose(); w.releaseLock();

    if (exitCode === 0) {
        tPrint('Exit 0', 'success');
    } else {
        tPrint(`Exit ${exitCode}`, 'err');
        // Find the most meaningful error line for AI context
        const errLine = outputBuf.split('\n').find(l =>
            l.includes('Error:') || l.includes('error:') || l.includes('Uncaught')
        ) || outputBuf;
        await aiExplainErrorInTerminal(errLine, 'javascript', editor.getValue());
    }
    attachShell();
}

async function runInteractive(type) {
    try { await getWC(); } catch (err) { tPrint(`Shell unavailable: ${err.message}`, 'err'); return; }
    detachShell();
    xterm.clear(); xterm.focus();
    const pty  = { terminal: { cols: xterm.cols, rows: xterm.rows } };
    const proc = type === 'repl_node'
        ? await wc.spawn('node', [], pty)
        : await wc.spawn('jsh',  [], pty);
    proc.output.pipeTo(new WritableStream({ write: d => xterm.write(d) }));
    const w   = proc.input.getWriter();
    const sub = xterm.onData(d => w.write(d));
    if (type === 'repl_node') tPrint('Node REPL — Ctrl+C twice to exit.', 'sys');
    await proc.exit;
    sub.dispose(); w.releaseLock();
    tPrint('Session ended. Reconnecting shell…', 'sys');
    await bootShell();
}

/**
 * Run C or Java via the Flask /api/run server-side endpoint.
 * Uses Server-Sent Events to stream output incrementally.
 * Requires gcc (for C) or javac+java (for Java) on the host machine.
 */
async function runJavaOrC(file) {
    const language = ext(file) === 'java' ? 'java' : 'c';
    const code = editor.getValue();

    tPrint(`\n\x1b[36m❯ Compiling ${language === 'java' ? 'Java' : 'C'}: ${file}\x1b[0m`, 'plain');

    return new Promise((resolve) => {
        fetch('/api/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ language, filename: file, code })
        }).then(response => {
            if (!response.ok) {
                tPrint(`Server error: ${response.status} ${response.statusText}`, 'err');
                resolve(); return;
            }
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let errorLines = [];   // collect error lines for hint analysis
            let hadError = false;

            function processChunk({ done, value }) {
                if (done) {
                    // After all output, call AI explanation if there were errors
                    if (hadError && errorLines.length > 0) {
                        aiExplainErrorInTerminal(errorLines.join('\n'), language, code)
                            .then(() => resolve());
                    } else {
                        resolve();
                    }
                    return;
                }
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop();
                lines.forEach(line => {
                    if (!line.startsWith('data: ')) return;
                    const msg = line.slice(6);
                    if (msg.startsWith('EXIT:')) {
                        const c = parseInt(msg.slice(5));
                        if (c === 0) tPrint('Exit 0', 'success');
                        else { tPrint(`Exit ${c}`, 'err'); hadError = true; }
                    } else if (msg.startsWith('ERR:')) {
                        const errText = msg.slice(4);
                        tPrint(errText, 'err');
                        errorLines.push(errText);
                        hadError = true;
                    } else {
                        tPrint(msg, 'plain');
                    }
                });
                reader.read().then(processChunk);
            }
            reader.read().then(processChunk);
        }).catch(err => {
            tPrint(`Cannot reach Flask server: ${err.message}`, 'err');
            tPrint('Make sure flask_server.py is running on port 8000.', 'sys');
            resolve();
        });
    });
}

async function checkCompilers() {
    try {
        const [checkRes, pkgRes] = await Promise.all([
            fetch('/api/check'),
            fetch('/api/packages').catch(() => null),
        ]);
        const tools = await checkRes.json();
        const pkgs  = pkgRes ? await pkgRes.json().catch(() => null) : null;

        const missing = [];
        if (!tools.gcc)   missing.push('gcc not found — C compilation unavailable');
        if (!tools.javac) missing.push('javac not found — Java compilation unavailable');
        if (!tools.java)  missing.push('java not found — Java runtime unavailable');

        if (missing.length) {
            tPrint('\n⚠ Compiler check:', 'sys');
            missing.forEach(l => tPrint('  ' + l, 'sys'));
            tPrint('Install missing compilers to enable C/Java execution.\n', 'sys');
        } else {
            const gccVer  = tools.gcc_version  ? ` (${tools.gcc_version.split(' ').slice(0,3).join(' ')})` : '';
            const javaVer = tools.java_version ? ` (${tools.java_version})`  : '';
            const cHdrs   = pkgs?.c?.headers?.length  ?? 0;
            const javaPkg = pkgs?.java?.packages?.length ?? 0;

            tPrint('', 'plain');
            tPrint('┌─ Compilers & Runtimes ─────────────────────────────────', 'sys');
            tPrint(`│  gcc   ✓${gccVer}`, 'sys');
            tPrint(`│  javac ✓${javaVer}`, 'sys');
            tPrint(`│  java  ✓`, 'sys');
            if (tools.node)  tPrint(`│  node  ✓`, 'sys');
            tPrint('├─ Available Packages ───────────────────────────────────', 'sys');
            tPrint(`│  Python  — ${PYODIDE_PACKAGES.length + MICROPIP_PACKAGES.length} packages (numpy, pandas, scipy, sklearn…)`, 'sys');
            tPrint(`│  Node.js — ${NODE_PACKAGES.length} packages (lodash, axios, mathjs, dayjs…)`, 'sys');
            if (cHdrs)   tPrint(`│  C       — ${cHdrs} headers + -lm -lpthread -lssl`, 'sys');
            if (javaPkg) tPrint(`│  Java    — ${javaPkg} stdlib classes (java.util.*, java.io.*…)`, 'sys');
            tPrint('└────────────────────────────────────────────────────────', 'sys');
        }
    } catch (_) {
        // Server not available; skip silently
    }
}

function setRunState(loading) {
    UI.runBtn.classList.toggle('loading', loading);
}

async function runCode() {
    if (!currentFile) { tPrint('No file open.', 'err'); return; }
    saveFile();
    setRunState(true);
    const e = ext(currentFile);
    if (UI.termPanel.classList.contains('collapsed')) toggleTerminal();
    try {
        if      (e === 'py')   { await runPython(); }
        else if (e === 'js')   { await runNode(); }
        else if (e === 'java') { await runJavaOrC(currentFile); }
        else if (e === 'c')    { await runJavaOrC(currentFile); }
        else { tPrint(`Unsupported file type: .${e}`, 'err'); }
    } finally {
        setRunState(false);
    }
}

UI.runBtn.onclick = runCode;
UI.runtimeSel.onchange = () => {
    const t = UI.runtimeSel.options[UI.runtimeSel.selectedIndex].text.replace(/^\S+\s*/, '');
    UI.sbRuntime.textContent = t;
};

// ─────────────────────────────────────────────
// Sidebar toggle
// ─────────────────────────────────────────────
function toggleSidebar() {
    UI.sidebar.classList.toggle('collapsed');
}

// ─────────────────────────────────────────────
// Keyboard shortcuts (global)
// ─────────────────────────────────────────────
document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter')             { e.preventDefault(); runCode(); }
    if (mod && e.key === 'n')                 { e.preventDefault(); promptNewFile(); }
    if (mod && e.key === 'b')                 { e.preventDefault(); toggleSidebar(); }
    if (mod && (e.key === '`' || e.key === '\\')) { e.preventDefault(); toggleTerminal(); }
    if (mod && e.key === 'Tab')               { e.preventDefault(); cycleTab(1); }
    if (e.key === 'Escape')                   { closeAllModals(); }
    if (e.key === '?' && !mod && document.activeElement.tagName === 'BODY') {
        $('shortcuts-modal').classList.remove('closed');
    }
});

function cycleTab(dir) {
    if (!openTabs.length) return;
    const i = openTabs.findIndex(t => t.filename === currentFile);
    openFile(openTabs[(i + dir + openTabs.length) % openTabs.length].filename);
}

function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.add('closed'));
}

UI.shortcutsBtn.onclick     = () => $('shortcuts-modal').classList.remove('closed');
UI.closeShortcuts.onclick   = () => $('shortcuts-modal').classList.add('closed');
UI.closePlot.onclick        = () => $('plot-modal').classList.add('closed');
$('shortcuts-modal').addEventListener('click', e => { if (e.target === $('shortcuts-modal')) closeAllModals(); });
$('plot-modal').addEventListener('click',      e => { if (e.target === $('plot-modal'))      closeAllModals(); });
if (UI.nfNew) UI.nfNew.onclick = promptNewFile;

// Expose for Pyodide matplotlib hook
window._showPlot = (dataUrl) => {
    UI.plotImage.src = dataUrl;
    $('plot-modal').classList.remove('closed');
};

// ─────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────
async function startApp() {
    initTerminal();
    initEditor();
    initDrag();

    // Service Worker
    if ('serviceWorker' in navigator) {
        try {
            await navigator.serviceWorker.register('sw.js');
            UI.netDot.className   = 'status-dot online';
            UI.netText.textContent = 'Offline Ready';
        } catch {
            UI.netDot.className   = 'status-dot offline';
            UI.netText.textContent = 'Online';
        }
    }

    await openDB();

    const all = await dbAll();
    if (all.length === 0) {
        dbPut('main.py',
`import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

# ── NumPy ─────────────────────────────────────
x = np.linspace(0, 2 * np.pi, 300)
print("NumPy  :", np.__version__)
print(f"sin(π/2) = {np.sin(np.pi/2):.6f}")

# ── Pandas ────────────────────────────────────
df = pd.DataFrame({
    'x':   x[:5].round(3),
    'sin': np.sin(x[:5]).round(4),
    'cos': np.cos(x[:5]).round(4),
})
print("\\nPandas :", pd.__version__)
print(df.to_string(index=False))

# ── Matplotlib plot ───────────────────────────
fig, axes = plt.subplots(1, 2, figsize=(10, 4))
fig.patch.set_facecolor('#0A0B10')

for ax in axes:
    ax.set_facecolor('#141720')
    for spine in ax.spines.values():
        spine.set_edgecolor('#2a2f45')
    ax.tick_params(colors='#7A8499')

axes[0].plot(x, np.sin(x), color='#5B9BF8', lw=2, label='sin(x)')
axes[0].plot(x, np.cos(x), color='#A78BFA', lw=2, label='cos(x)')
axes[0].set_title('Sine & Cosine', color='#E2E8F4')
axes[0].legend(facecolor='#1A1E2B', labelcolor='#E2E8F4', edgecolor='#2a2f45')
axes[0].set_xlabel('x', color='#7A8499')

axes[1].bar(df['x'], df['sin'], color='#34D399', alpha=0.8, label='sin (first 5)')
axes[1].bar(df['x'], df['cos'], color='#FB923C', alpha=0.8, label='cos (first 5)')
axes[1].set_title('Bar Chart', color='#E2E8F4')
axes[1].legend(facecolor='#1A1E2B', labelcolor='#E2E8F4', edgecolor='#2a2f45')
axes[1].set_xlabel('x', color='#7A8499')

plt.tight_layout()
plt.show()   # ← captured by FORGE and shown in plot modal
`);
        dbPut('index.js',
`// Node.js
const os = require('os');

function fibonacci(n) {
    const seq = [0, 1];
    for (let i = 2; i < n; i++) seq.push(seq[i-1] + seq[i-2]);
    return seq.slice(0, n);
}

console.log("FORGE IDE · JavaScript");
console.log("Node:", process.version, "| OS:", os.platform());
console.log("Fibonacci(10):", fibonacci(10).join(", "));
`);
        dbPut('Main.java',
`// Run in terminal: javac Main.java && java Main
class Main {
    public static void main(String[] args) {
        System.out.println("FORGE IDE · Java");
        int[] arr = {9, 3, 7, 1, 5, 8, 2};
        java.util.Arrays.sort(arr);
        System.out.print("Sorted: ");
        for (int x : arr) System.out.print(x + " ");
        System.out.println();
    }
}
`);
        dbPut('hello.c',
`// Run in terminal: gcc hello.c -lm -o hello && ./hello
#include <stdio.h>
#include <math.h>

int main() {
    printf("FORGE IDE · C\\n");
    printf("sqrt(2) = %.8f\\n", sqrt(2.0));
    return 0;
}
`);
    }

    await refreshTree();
    const fresh = await dbAll();
    if (fresh.length > 0) {
        const first = fresh.find(f => f.name === 'main.py') ?? fresh[0];
        await openFile(first.name);
    }

    // All ready — hide the loading overlay
    hideLoading();

    // Non-blocking: compiler check + shell boot
    checkCompilers();
    bootShell();
}

startApp();

// ═════════════════════════════════════════════════════════════
// NVIDIA AI ASSISTANT — NIM Integration
// Uses the OpenAI-compatible NVIDIA endpoint with SSE streaming.
// API key stored in localStorage (never sent to any server).
// ═════════════════════════════════════════════════════════════


const AI = {
    panel:          $('ai-panel'),
    toggleBtn:      $('ai-toggle-btn'),
    closeBtn:       $('ai-close-btn'),
    settingsBtn:    $('ai-settings-btn'),
    messages:       $('ai-messages'),
    input:          $('ai-input'),
    sendBtn:        $('ai-send-btn'),
    explainBtn:     $('ai-explain-btn'),
    reviewBtn:      $('ai-review-btn'),
    optimizeBtn:    $('ai-optimize-btn'),
    fixBtn:        $('ai-fix-btn'),

    // Settings modal
    settingsModal:  $('ai-settings-modal'),
    closeSettings:  $('close-ai-settings-btn'),
    keyInput:       $('nvidia-api-key-input'),
    keyToggle:      $('ai-key-toggle-btn'),
    modelSelect:    $('nvidia-model-select'),
    saveKeyBtn:     $('ai-key-save-btn'),
    clearKeyBtn:    $('ai-key-clear-btn'),
    keyStatus:      $('ai-key-status'),
};

// ── State ─────────────────────────────────────────────────────
// lastTermError declared in top-level state.
let aiPanelOpen   = false;
let aiStreaming   = false;

// ── Load saved preferences ────────────────────────────────────
function aiLoadPrefs() {
    const savedKey   = localStorage.getItem(NVIDIA_KEY_LS) || '';
    const savedModel = localStorage.getItem(NVIDIA_MODEL_LS) || 'meta/llama-3.3-70b-instruct';
    if (AI.keyInput)   AI.keyInput.value   = savedKey;
    if (AI.modelSelect) AI.modelSelect.value = savedModel;
}
aiLoadPrefs();

// ── Panel toggle ──────────────────────────────────────────────
function openAIPanel() {
    aiPanelOpen = true;
    AI.panel.classList.add('open');
    AI.toggleBtn.classList.add('active');
    AI.input.focus();
}
function closeAIPanel() {
    aiPanelOpen = false;
    AI.panel.classList.remove('open');
    AI.toggleBtn.classList.remove('active');
}
function toggleAIPanel() {
    if (aiPanelOpen) closeAIPanel(); else openAIPanel();
}

AI.toggleBtn.onclick = toggleAIPanel;
AI.closeBtn.onclick  = closeAIPanel;

// ── Settings modal ────────────────────────────────────────────
AI.settingsBtn.onclick  = () => AI.settingsModal.classList.remove('closed');
AI.closeSettings.onclick = () => AI.settingsModal.classList.add('closed');
AI.settingsModal.addEventListener('click', e => {
    if (e.target === AI.settingsModal) AI.settingsModal.classList.add('closed');
});

// Show/hide key
AI.keyToggle.onclick = () => {
    const isPass = AI.keyInput.type === 'password';
    AI.keyInput.type = isPass ? 'text' : 'password';
};

AI.saveKeyBtn.onclick = () => {
    const key   = AI.keyInput.value.trim();
    const model = AI.modelSelect.value;
    if (!key) {
        showAiKeyStatus('Please enter an API key.', 'err');
        return;
    }
    if (!key.startsWith('nvapi-')) {
        showAiKeyStatus('⚠ Key should start with "nvapi-" — double-check it.', 'err');
        return;
    }
    localStorage.setItem(NVIDIA_KEY_LS, key);
    localStorage.setItem(NVIDIA_MODEL_LS, model);
    showAiKeyStatus('✓ API key saved! AI features are ready.', 'ok');
};

AI.clearKeyBtn.onclick = () => {
    localStorage.removeItem(NVIDIA_KEY_LS);
    localStorage.removeItem(NVIDIA_MODEL_LS);
    AI.keyInput.value = '';
    showAiKeyStatus('Key cleared.', 'err');
};

function showAiKeyStatus(msg, cls) {
    AI.keyStatus.textContent = msg;
    AI.keyStatus.className = 'ai-key-status ' + cls;
}

// ── Message rendering ─────────────────────────────────────────
function appendAiMsg(role, text) {
    // Remove welcome screen on first real message
    const welcome = AI.messages.querySelector('.ai-welcome');
    if (welcome) welcome.remove();

    const wrap  = document.createElement('div');
    wrap.className = `ai-msg ${role}`;
    wrap.innerHTML = `<span class="ai-msg-label">${role === 'user' ? 'YOU' : 'AI'}</span>
        <div class="ai-msg-bubble"></div>`;
    const bubble = wrap.querySelector('.ai-msg-bubble');
    bubble.textContent = text;
    AI.messages.appendChild(wrap);
    AI.messages.scrollTop = AI.messages.scrollHeight;
    return bubble;
}

function appendThinkingBubble() {
    const welcome = AI.messages.querySelector('.ai-welcome');
    if (welcome) welcome.remove();

    const wrap = document.createElement('div');
    wrap.className = 'ai-msg assistant';
    wrap.innerHTML = `<span class="ai-msg-label">AI</span>
        <div class="ai-thinking-bubble">
            <div class="ai-thinking-dot"></div>
            <div class="ai-thinking-dot"></div>
            <div class="ai-thinking-dot"></div>
        </div>`;
    AI.messages.appendChild(wrap);
    AI.messages.scrollTop = AI.messages.scrollHeight;
    return wrap;
}

// ── Format AI markdown-ish output ─────────────────────────────
function formatAiResponse(text) {
    // Wrap ```...``` in <pre><code>
    return text
        .replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
            `<pre><code>${escHtml(code.trim())}</code></pre>`)
        .replace(/`([^`]+)`/g, (_, c) => `<code>${escHtml(c)}</code>`);
}
function escHtml(s) {
    return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Core API call with streaming ──────────────────────────────
async function callNvidiaAI(systemPrompt, userMessage) {
    const key   = localStorage.getItem(NVIDIA_KEY_LS);
    const model = localStorage.getItem(NVIDIA_MODEL_LS) || 'meta/llama-3.3-70b-instruct';

    if (!key) {
        appendAiMsg('assistant', '⚙ No NVIDIA API key set. Click the ⚙ button at the top of this panel to add your key from build.nvidia.com.');
        // Auto-open settings modal
        setTimeout(() => AI.settingsModal.classList.remove('closed'), 400);
        return;
    }

    aiStreaming = true;
    AI.sendBtn.disabled = true;

    const thinkEl = appendThinkingBubble();

    let fullText = '';
    let bubbleEl = null;
    let msgWrap  = null;

    try {
        const resp = await fetch(`${NVIDIA_BASE}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${key}`,
            },
            body: JSON.stringify({
                model,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user',   content: userMessage },
                ],
                stream: true,
                max_tokens: 1024,
                temperature: 0.4,
            }),
        });

        if (!resp.ok) {
            const err = await resp.text();
            thinkEl.remove();
            let friendly = `API error ${resp.status}`;
            if (resp.status === 401) friendly = '🔒 Invalid API key — check it in the ⚙ settings.';
            else if (resp.status === 402) friendly = '💳 Out of NVIDIA credits — visit build.nvidia.com.';
            else if (resp.status === 429) friendly = '⏳ Rate limit hit — wait a moment and try again.';
            appendAiMsg('assistant', friendly);
            return;
        }

        const decoder = new TextDecoderStream();
        const stream  = resp.body.pipeThrough(decoder);
        const sReader = stream.getReader();

        // Replace thinking bubble with real message bubble
        thinkEl.remove();
        msgWrap = document.createElement('div');
        msgWrap.className = 'ai-msg assistant';
        msgWrap.innerHTML = `<span class="ai-msg-label">AI</span>
            <div class="ai-msg-bubble"></div>`;
        bubbleEl = msgWrap.querySelector('.ai-msg-bubble');
        AI.messages.appendChild(msgWrap);

        let buf = '';
        while (true) {
            const { done, value } = await sReader.read();
            if (done) break;
            buf += value;
            const lines = buf.split('\n');
            buf = lines.pop(); // incomplete line kept
            for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const data = line.slice(6).trim();
                if (data === '[DONE]') break;
                try {
                    const parsed = JSON.parse(data);
                    const delta  = parsed.choices?.[0]?.delta?.content || '';
                    fullText += delta;
                    bubbleEl.innerHTML = formatAiResponse(fullText);
                    AI.messages.scrollTop = AI.messages.scrollHeight;
                } catch (_) {}
            }
        }
    } catch (err) {
        thinkEl?.remove();
        appendAiMsg('assistant', `⚠ Request failed: ${err.message}\n\nMake sure your key is valid at build.nvidia.com.`);
    } finally {
        aiStreaming = false;
        AI.sendBtn.disabled = false;
        AI.messages.scrollTop = AI.messages.scrollHeight;
    }
}

// ── Send user message ─────────────────────────────────────────
const FORGE_SYSTEM = `You are an expert AI coding assistant built into FORGE IDE.
You help developers write, debug, review, and improve code.
Be concise, precise, and helpful. Format code with markdown code blocks.
Supported languages: Python, JavaScript, Java, C.`;

async function sendAiMessage(userText, systemOverride) {
    if (aiStreaming) return;
    const text = (userText || AI.input.value).trim();
    if (!text) return;
    AI.input.value = '';
    autoResizeInput();
    appendAiMsg('user', text);
    await callNvidiaAI(systemOverride || FORGE_SYSTEM, text);
}

AI.sendBtn.onclick = () => sendAiMessage();

// Enter to send, Shift+Enter for newline
AI.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendAiMessage();
    }
});

function autoResizeInput() {
    AI.input.style.height = 'auto';
    AI.input.style.height = Math.min(AI.input.scrollHeight, 120) + 'px';
}
AI.input.addEventListener('input', autoResizeInput);

// ── Quick action handlers ─────────────────────────────────────
AI.explainBtn.onclick = () => {
    if (!currentFile || !editor) return;
    const code = editor.getValue();
    const l    = lang(currentFile).label;
    openAIPanel();
    sendAiMessage(
        `Explain this ${l} code clearly and concisely:\n\`\`\`${ext(currentFile)}\n${code}\n\`\`\``,
        FORGE_SYSTEM
    );
};

AI.reviewBtn.onclick = () => {
    if (!currentFile || !editor) return;
    const code = editor.getValue();
    const l    = lang(currentFile).label;
    openAIPanel();
    sendAiMessage(
        `Review this ${l} code. List bugs, code smells, or improvements. Be specific.\n\`\`\`${ext(currentFile)}\n${code}\n\`\`\``,
        FORGE_SYSTEM
    );
};

AI.optimizeBtn.onclick = () => {
    if (!currentFile || !editor) return;
    const code = editor.getValue();
    const l    = lang(currentFile).label;
    openAIPanel();
    sendAiMessage(
        `Optimize this ${l} code for performance and readability. Show the improved version with a brief explanation of changes.\n\`\`\`${ext(currentFile)}\n${code}\n\`\`\``,
        FORGE_SYSTEM
    );
};

AI.fixBtn.onclick = () => {
    if (!currentFile || !editor) return;
    const code  = editor.getValue();
    const error = lastTermError || '(no recent error captured)';
    openAIPanel();
    sendAiMessage(
        `Fix this ${lang(currentFile).label} code based on the error below. Show the fixed code.\n\nError:\n${error}\n\nCode:\n\`\`\`${ext(currentFile)}\n${code}\n\`\`\``,
        FORGE_SYSTEM
    );
};

// ── Keyboard: Ctrl+Shift+A to toggle AI panel ─────────────────
document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        toggleAIPanel();
    }
});

