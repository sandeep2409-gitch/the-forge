import subprocess
import tempfile
import os
import json
from flask import Flask, request, jsonify, Response, stream_with_context

app = Flask(__name__, static_url_path='', static_folder='.')

@app.after_request
def add_security_headers(response):
    response.headers['Cross-Origin-Embedder-Policy'] = 'require-corp'
    response.headers['Cross-Origin-Opener-Policy'] = 'same-origin'
    response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0'
    return response

@app.route('/')
def index():
    return app.send_static_file('index.html')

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
                
                yield f"data: $ gcc {filename} -lm -o out\n\n"
                comp = subprocess.run(
                    ['gcc', src_path, '-lm', '-o', out_path],
                    capture_output=True, text=True, timeout=20
                )
                if comp.stderr:
                    for line in comp.stderr.splitlines():
                        yield f"data: ERR:{line}\n\n"
                if comp.returncode != 0:
                    yield f"data: EXIT:{comp.returncode}\n\n"
                    return
                yield "data: Compiled OK — running...\n\n"
                # Run
                try:
                    run = subprocess.run(
                        [out_path], capture_output=True, text=True, timeout=10
                    )
                    for line in (run.stdout + run.stderr).splitlines():
                        yield f"data: {line}\n\n"
                    yield f"data: EXIT:{run.returncode}\n\n"
                except subprocess.TimeoutExpired:
                    yield "data: ERR:Timeout — program ran for more than 10 seconds.\n\n"
                    yield "data: EXIT:1\n\n"

            elif language == 'java':
                
                classname = filename.replace('.java', '')
                yield f"data: $ javac {filename}\n\n"
                comp = subprocess.run(
                    ['javac', src_path],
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
                        ['java', classname],
                        capture_output=True, text=True, timeout=10, cwd=tmpdir
                    )
                    for line in (run.stdout + run.stderr).splitlines():
                        yield f"data: {line}\n\n"
                    yield f"data: EXIT:{run.returncode}\n\n"
                except subprocess.TimeoutExpired:
                    yield "data: ERR:Timeout — program ran for more than 10 seconds.\n\n"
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
    """Check which compilers are available on this system."""
    tools = {}
    for tool in ['gcc', 'javac', 'java', 'node', 'python3']:
        try:
            r = subprocess.run(['which', tool], capture_output=True, text=True)
            tools[tool] = r.stdout.strip() if r.returncode == 0 else None
        except Exception:
            tools[tool] = None
    return jsonify(tools)

if __name__ == '__main__':
    print("🔥 FORGE IDE — Flask Backend")
    print("⚡ http://127.0.0.1:8000")
    print("🔒 COOP/COEP headers active (required for WebContainer)\n")
    app.run(host='0.0.0.0', port=8000, threaded=True)
