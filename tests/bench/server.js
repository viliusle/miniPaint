/*
 * Static server for benchmark and smoke tests: serves repo root, but /dist/ from the build folder given as argument.
 * usage: node tests/bench/server.js <build_dir> <port>
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const build_dir = path.resolve(process.argv[2]);
const port = parseInt(process.argv[3] || '8124');

const types = {
	'.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
	'.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
	'.ico': 'image/x-icon', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2',
};

http.createServer(function (request, response) {
	var url_path = decodeURIComponent(request.url.split('?')[0]);
	if (url_path.endsWith('/')) url_path += 'index.html';

	var file = url_path.startsWith('/dist/')
		? path.join(build_dir, url_path.substring('/dist/'.length))
		: path.join(root, url_path);
	var base = url_path.startsWith('/dist/') ? build_dir : root;
	if (!path.resolve(file).startsWith(base)) {
		response.writeHead(403);
		return response.end();
	}

	fs.readFile(file, function (error, data) {
		if (error) {
			response.writeHead(404);
			return response.end();
		}
		response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
		response.end(data);
	});
}).listen(port, function () {
	console.log('test server: http://localhost:' + port + '/');
});
