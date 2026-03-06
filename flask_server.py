import subprocess
import tempfile
import os
import json
from flask import Flask, request, jsonify, Response, stream_with_context

app = Flask(__name__, static_url_path='', static_folder='.')

# ─── Available standard headers / packages advertised to the IDE ──────────────
C_HEADERS = [
    # I/O
    'stdio.h', 'stdlib.h', 'string.h', 'math.h', 'time.h', 'ctype.h',
    # Data structures & algorithms
    'stddef.h', 'stdint.h', 'stdbool.h', 'limits.h', 'float.h',
    # Memory / pointers
    'stdarg.h', 'setjmp.h', 'signal.h', 'errno.h', 'assert.h',
    # POSIX
    'unistd.h', 'fcntl.h', 'sys/types.h', 'sys/stat.h',
    'sys/wait.h', 'dirent.h', 'pthread.h',
    # Networking
    'sys/socket.h', 'netinet/in.h', 'arpa/inet.h', 'netdb.h',
    # Advanced
    'complex.h', 'tgmath.h', 'iso646.h', 'wchar.h', 'wctype.h',
]

JAVA_PACKAGES = [
    # Core
    'java.lang.*', 'java.util.*', 'java.io.*', 'java.math.*',
    # Collections (always available)
    'java.util.ArrayList', 'java.util.LinkedList', 'java.util.HashMap',
    'java.util.HashSet', 'java.util.TreeMap', 'java.util.TreeSet',
    'java.util.Stack', 'java.util.Queue', 'java.util.PriorityQueue',
    'java.util.ArrayDeque', 'java.util.Collections', 'java.util.Arrays',
    # Streams / functional (Java 8+)
    'java.util.stream.*', 'java.util.function.*', 'java.util.Optional',
    # I/O
    'java.io.BufferedReader', 'java.io.InputStreamReader', 'java.io.File',
    'java.io.FileReader', 'java.io.FileWriter', 'java.io.PrintWriter',
    # String / regex
    'java.util.regex.*', 'java.util.Scanner',
    # Math
    'java.math.BigInteger', 'java.math.BigDecimal',
    # Concurrency
    'java.util.concurrent.*',
    # Networking
    'java.net.*',
    # Time (Java 8+)
    'java.time.*',
    # Formatting
    'java.text.*',
]

@app.after_request
def add_security_headers(response):
    response.headers['Cross-Origin-Embedder-Policy'] = 'require-corp'
    response.headers['Cross-Origin-Opener-Policy'] = 'same-origin'
    response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0'
    return response

@app.route('/')
def index():
    return app.send_static_file('index.html')

@app.route('/api/packages', methods=['GET'])
def get_packages():
    """Return the list of available packages/headers per language."""
    return jsonify({
        'c':    {'headers': C_HEADERS, 'flags': ['-lm', '-lpthread', '-lssl', '-lcrypto']},
        'java': {'packages': JAVA_PACKAGES},
    })

@app.route('/api/run', methods=['POST'])
def run_code():
    """
    Compile and run C or Java code on the server using native compilers.
    Body: { "language": "c"|"java", "filename": "hello.c"|"Main.java", "code": "..." }
    Returns a streaming text/event-stream of output lines.
    """
    data = request.get_json(force=True)
    language = data.get('language', '').lower()
    filename = data.get('filename', 'main')
    code     = data.get('code', '')

    def stream():
        with tempfile.TemporaryDirectory() as tmpdir:
            src_path = os.path.join(tmpdir, filename)
            with open(src_path, 'w') as f:
                f.write(code)

            if language == 'c':
                out_path = os.path.join(tmpdir, 'out')

                # Build a comprehensive set of flags
                # -lm math, -lpthread POSIX threads, try ssl/crypto if available
                base_flags = ['-lm', '-lpthread', '-Wall', '-Wno-unused-result']
                ssl_flags  = []
                try:
                    r = subprocess.run(['pkg-config', '--libs', 'openssl'],
                                       capture_output=True, text=True)
                    if r.returncode == 0:
                        ssl_flags = r.stdout.strip().split()
                except Exception:
                    pass

                compile_cmd = ['gcc', src_path, '-o', out_path, '-O1'] + base_flags + ssl_flags
                flag_str    = ' '.join(['-lm', '-lpthread'] + ssl_flags)
                yield f"data: $ gcc {filename} {flag_str} -o out\n\n"

                comp = subprocess.run(
                    compile_cmd,
                    capture_output=True, text=True, timeout=30
                )
                if comp.stderr:
                    for line in comp.stderr.splitlines():
                        yield f"data: ERR:{line}\n\n"
                if comp.returncode != 0:
                    yield f"data: EXIT:{comp.returncode}\n\n"
                    return
                yield "data: Compiled OK — running...\n\n"
                try:
                    run = subprocess.run(
                        [out_path], capture_output=True, text=True, timeout=15
                    )
                    for line in (run.stdout + run.stderr).splitlines():
                        yield f"data: {line}\n\n"
                    yield f"data: EXIT:{run.returncode}\n\n"
                except subprocess.TimeoutExpired:
                    yield "data: ERR:Timeout — program ran for more than 15 seconds.\n\n"
                    yield "data: EXIT:1\n\n"

            elif language == 'java':
                classname = filename.replace('.java', '')

                # Build classpath: tmpdir + any jars in a libs/ folder next to server
                server_dir = os.path.dirname(os.path.abspath(__file__))
                libs_dir   = os.path.join(server_dir, 'java_libs')
                classpath  = tmpdir
                if os.path.isdir(libs_dir):
                    jars = [os.path.join(libs_dir, f)
                            for f in os.listdir(libs_dir) if f.endswith('.jar')]
                    if jars:
                        classpath += ':' + ':'.join(jars)

                yield f"data: $ javac {filename}\n\n"
                comp = subprocess.run(
                    ['javac', '-encoding', 'UTF-8', '-cp', classpath, src_path],
                    capture_output=True, text=True, timeout=30, cwd=tmpdir
                )
                if comp.stderr:
                    for line in comp.stderr.splitlines():
                        yield f"data: ERR:{line}\n\n"
                if comp.returncode != 0:
                    yield f"data: EXIT:{comp.returncode}\n\n"
                    return
                yield f"data: Compiled OK — running java {classname}...\n\n"
                try:
                    run = subprocess.run(
                        ['java', '-cp', classpath, classname],
                        capture_output=True, text=True, timeout=15, cwd=tmpdir
                    )
                    for line in (run.stdout + run.stderr).splitlines():
                        yield f"data: {line}\n\n"
                    yield f"data: EXIT:{run.returncode}\n\n"
                except subprocess.TimeoutExpired:
                    yield "data: ERR:Timeout — program ran for more than 15 seconds.\n\n"
                    yield "data: EXIT:1\n\n"

            else:
                yield f"data: ERR:Unknown language '{language}'\n\n"
                yield "data: EXIT:1\n\n"

    return Response(
        stream_with_context(stream()),
        mimetype='text/event-stream',
        headers={
            'X-Accel-Buffering': 'no',
            'Cache-Control': 'no-cache',
        }
    )

@app.route('/api/check', methods=['GET'])
def check_tools():
    """Check which compilers/runtimes are available on this system."""
    tools = {}
    for tool in ['gcc', 'javac', 'java', 'node', 'python3', 'npm', 'pkg-config']:
        try:
            r = subprocess.run(['which', tool], capture_output=True, text=True)
            tools[tool] = r.stdout.strip() if r.returncode == 0 else None
        except Exception:
            tools[tool] = None

    # Get gcc version for context
    if tools.get('gcc'):
        try:
            v = subprocess.run(['gcc', '--version'], capture_output=True, text=True)
            tools['gcc_version'] = v.stdout.splitlines()[0] if v.stdout else None
        except Exception:
            pass

    # Get java version
    if tools.get('java'):
        try:
            v = subprocess.run(['java', '-version'], capture_output=True, text=True)
            tools['java_version'] = (v.stderr or v.stdout).splitlines()[0] if (v.stderr or v.stdout) else None
        except Exception:
            pass

    return jsonify(tools)

if __name__ == '__main__':
    print("🔥 FORGE IDE — Flask Backend")
    print("⚡ http://127.0.0.1:8000")
    print("🔒 COOP/COEP headers active (required for WebContainer)\n")
    print(f"📦 C headers: {len(C_HEADERS)} standard headers available")
    print(f"📦 Java: {len(JAVA_PACKAGES)} stdlib packages available\n")
    app.run(host='0.0.0.0', port=8000, threaded=True)
