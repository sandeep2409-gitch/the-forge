# ⚡ FORGE IDE

<p align="center">
  <img src="https://img.shields.io/badge/Python-Pyodide%20WASM-3776AB?style=for-the-badge&logo=python&logoColor=white"/>
  <img src="https://img.shields.io/badge/JavaScript-Node.js%20WebContainer-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black"/>
  <img src="https://img.shields.io/badge/Java-JDK%20via%20Flask-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white"/>
  <img src="https://img.shields.io/badge/C-GCC%20via%20Flask-A8B9CC?style=for-the-badge&logo=c&logoColor=black"/>
  <img src="https://img.shields.io/badge/AI-NVIDIA%20NIM-76B900?style=for-the-badge&logo=nvidia&logoColor=white"/>
</p>

<p align="center">
  A premium, offline-first browser IDE that runs <strong>Python, JavaScript, Java, and C</strong> directly in the browser — with 50+ pre-loaded packages per language, a persistent interactive terminal, and an AI coding assistant powered by <strong>NVIDIA NIM</strong>.
</p>

---

## ✨ Features

### 🖥️ Multi-Language Execution

| Language         | Engine                     | How it runs                          |
| ---------------- | -------------------------- | ------------------------------------ |
| 🐍 **Python**    | Pyodide (WebAssembly)      | Fully in-browser, zero server needed |
| ⬡ **JavaScript** | Node.js (WebContainer)     | In-browser Node.js runtime           |
| ☕ **Java**      | `javac` + `java` via Flask | Compiles and runs on your machine    |
| ⚙ **C**          | `gcc` via Flask            | Compiles with `-lm -lpthread -Wall`  |

### 📦 50+ Pre-Loaded Packages

**Python (Pyodide + micropip)**
`numpy` · `pandas` · `matplotlib` · `scipy` · `sympy` · `scikit-learn` · `statsmodels` · `networkx` · `seaborn` · `pillow` · `beautifulsoup4` · `lxml` · `pyyaml` · `regex` · `tqdm` · `pytz` · `cryptography` · `aiohttp` · `rich` · `pydantic` · `loguru` · `click` · `Faker` · `arrow` · `humanize` · + more

**JavaScript (npm via WebContainer)**
`lodash` · `axios` · `mathjs` · `dayjs` · `moment` · `date-fns` · `ramda` · `lodash` · `joi` · `validator` · `uuid` · `nanoid` · `dotenv` · `chalk` · `yaml` · `cheerio` · `csv-parse` · `simple-statistics` · `slugify` · `p-queue` · `bluebird` · + more

**Java** — Full JDK stdlib: `java.util.*` · `java.io.*` · `java.math.*` · `java.util.stream.*` · `java.time.*` · `java.util.concurrent.*` · `java.net.*` · BigInteger · Scanner · Collections · Arrays · + more

**C** — 32 standard headers: `stdio.h` · `stdlib.h` · `math.h` · `string.h` · `pthread.h` · `stdbool.h` · `stdint.h` · `time.h` · `assert.h` · `errno.h` · `sys/socket.h` · `complex.h` · + more

### 🤖 AI Assistant — NVIDIA NIM

- Powered by **Meta Llama 3.3 70B** (or Llama 3.1 8B, Mixtral 8x22B, DeepSeek R1, Nemotron 70B)
- **Auto error explanation**: Every time your code crashes, the AI instantly explains the error in plain English and suggests a fix — streamed live into the terminal
- **AI Chat Panel**: Ask anything about your code — explain, review, optimize, or fix
- **Quick Actions**: One-click Explain / Review / Optimize / Fix Error buttons
- API key stored in `localStorage` — never leaves your machine
- Get a free key at [build.nvidia.com](https://build.nvidia.com)

### 🛠️ Editor (CodeMirror 5)

- Syntax highlighting for Python · JavaScript · Java · C
- Monokai / Dracula / Material themes
- Auto-complete, bracket matching, code folding
- Find & Replace · Toggle comments · Multi-tab support
- Dirty-file indicators · Auto-save to IndexedDB
- Keyboard shortcut cheat sheet

### 🖥️ Terminal (xterm.js)

- Persistent interactive JSH shell (WebContainer)
- Inline AI error explanations with NVIDIA NIM streaming
- Static fallback hints when no API key is set

### 🎨 Design

- Premium dark glassmorphism UI
- Resizable sidebar and terminal panels
- Animated loading overlay · Save toast notifications
- Status bar with cursor position, language, selection info

---

## 🚀 Getting Started

### Prerequisites

```bash
# Required for serving (COOP/COEP headers needed by WebContainer)
pip install flask

# Optional: for Java support
# Install JDK (https://adoptium.net/)

# Optional: for C support
# macOS: xcode-select --install
# Linux: sudo apt install gcc
```

### Run Locally

```bash
git clone https://github.com/YOUR_USERNAME/forge-ide.git
cd forge-ide

# Start the Flask dev server (required for WebContainer + Java/C compilation)
python3 flask_server.py
```

Then open **http://localhost:8000** in your browser.

> ⚠️ **Important:** You must serve via Flask (or another server with COOP/COEP headers). Opening `index.html` directly will disable WebContainer and Node.js support.

---

## 🤖 Setting Up NVIDIA AI

1. Go to [build.nvidia.com](https://build.nvidia.com) and create a free account
2. Generate an API key (starts with `nvapi-`)
3. In FORGE IDE, click the **AI** button in the top-right toolbar
4. Click the ⚙ gear icon → paste your key → **Save Key**

That's it! Every time your code errors, the AI will explain it live in the terminal.

---

## 📁 Project Structure

```
forge-ide/
├── index.html          # App shell + all UI markup
├── styles.css          # Premium dark design system
├── app.js              # Core IDE logic (Editor · Terminal · AI · Runtimes)
├── flask_server.py     # Backend: C/Java compilation + COOP/COEP headers
├── manifest.json       # PWA manifest
├── sw.js               # Service worker (offline support)
└── java_libs/          # Optional: drop .jar files here for Java classpath
```

---

## ⌨️ Keyboard Shortcuts

| Shortcut       | Action             |
| -------------- | ------------------ |
| `Ctrl+Enter`   | Run current file   |
| `Ctrl+S`       | Save file          |
| `Ctrl+N`       | New file           |
| `Ctrl+W`       | Close tab          |
| `Ctrl+Tab`     | Next tab           |
| `Ctrl+B`       | Toggle sidebar     |
| `` Ctrl+` ``   | Toggle terminal    |
| `Ctrl+Shift+A` | Toggle AI panel    |
| `Ctrl+Space`   | Autocomplete       |
| `Ctrl+/`       | Toggle comment     |
| `Ctrl+F`       | Find               |
| `Ctrl+H`       | Find & Replace     |
| `?`            | Keyboard shortcuts |

---

## 🔧 Adding Java JARs

Drop any `.jar` files into a `java_libs/` folder next to `flask_server.py` — they'll be automatically added to the Java classpath at compile and run time.

```bash
mkdir java_libs
cp gson-2.10.1.jar java_libs/
# Now you can: import com.google.gson.*;
```

---

## 📡 API Endpoints (Flask)

| Endpoint        | Method | Description                                     |
| --------------- | ------ | ----------------------------------------------- |
| `/`             | GET    | Serves `index.html`                             |
| `/api/run`      | POST   | Compile & stream-run C or Java                  |
| `/api/check`    | GET    | Check compiler availability + versions          |
| `/api/packages` | GET    | List available C headers & Java stdlib packages |

### `/api/run` Request Body

```json
{
  "language": "c",
  "filename": "hello.c",
  "code": "#include <stdio.h>\nint main(){printf(\"hi\");}"
}
```

---

## 🌐 How It Works

```
Browser
  ├── Python  → Pyodide (WebAssembly) — runs entirely in browser
  ├── Node.js → WebContainer API     — in-browser Node.js VM
  └── Java/C  → fetch /api/run       → Flask → gcc / javac → stream output back

AI
  └── Browser → fetch NVIDIA NIM API (integrate.api.nvidia.com)
             → Server-Sent Events stream → xterm.js terminal / AI chat panel
```

---

## 🛡️ Security & Privacy

- **No code is sent to any server you don't control.** Python and JavaScript run entirely in your browser via WebAssembly and WebContainer.
- Java and C code is sent to your **local** Flask server (running on your own machine, port 8000).
- NVIDIA API key is stored in `localStorage` only and sent directly from your browser to NVIDIA's API — never via Flask.

---

## 🤝 Contributing

Pull requests are welcome! For major changes, please open an issue first to discuss what you'd like to change.

```bash
git clone https://github.com/YOUR_USERNAME/forge-ide.git
cd forge-ide
# Make your changes...
python3 flask_server.py  # Test locally
```

---

## 📄 License

MIT © 2025 — see [LICENSE](LICENSE) for details.

---

<p align="center">Built with ❤️ using <a href="https://codemirror.net/">CodeMirror</a> · <a href="https://xtermjs.org/">xterm.js</a> · <a href="https://pyodide.org/">Pyodide</a> · <a href="https://webcontainers.io/">WebContainers</a> · <a href="https://build.nvidia.com/">NVIDIA NIM</a></p>
