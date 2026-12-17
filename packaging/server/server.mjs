import http from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'app');
const address = 'http://127.0.0.1:4179';
const identityPath = '/__tk_title_inspector_identity__';
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv':'text/csv; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon', '.woff2':'font/woff2' };
const noOpen = process.argv.includes('--no-open');
let identity;
try {
  identity = JSON.parse(await readFile(join(root, 'release.json'), 'utf8'));
  if (identity.appId !== 'tk-title-inspector' || typeof identity.buildId !== 'string' || !identity.buildId.trim()) throw Error('版本标记无效');
} catch (error) {
  console.error(`启动失败：无法读取发布版本标记（${error.message}）。请重新解压完整试用包。`);
  process.exit(1);
}
function openBrowser() {
  if (noOpen) return;
  const [command, args] = process.platform === 'darwin' ? ['open', [address]] : process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', 'start', '', address]] : ['xdg-open', [address]];
  const child = spawn(command, args, { detached:true, stdio:'ignore', windowsHide:true });
  child.on('error', () => console.error(`无法自动打开浏览器，请手动访问 ${address}`));
  child.on('exit', code => { if (code && code !== 0) console.error(`无法自动打开浏览器，请手动访问 ${address}`); });
  child.unref();
}
const server = http.createServer(async (req, res) => {
  if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, {Allow:'GET, HEAD'}).end(); return; }
  const rawPath = (req.url || '').split('?')[0];
  if (rawPath === identityPath) {
    const body = JSON.stringify({appId:identity.appId,buildId:identity.buildId});
    res.writeHead(200, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  try {
    const decoded = decodeURIComponent(rawPath);
    if (!decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('\0') || decoded.split('/').some(part => part === '..' || part === '.')) throw Error('invalid path');
    const target = resolve(app, `.${decoded === '/' ? '/index.html' : decoded}`);
    if (!target.startsWith(app + sep)) throw Error('outside app');
    const realApp = await realpath(app), realTarget = await realpath(target);
    if (!realTarget.startsWith(realApp + sep) || !(await stat(realTarget)).isFile()) throw Error('not a file');
    const mime = types[extname(realTarget).toLowerCase()];
    if (!mime) throw Error('unsupported');
    const body = await readFile(realTarget);
    res.writeHead(200, {'Content-Type':mime,'Content-Length':body.length,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}).end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}).end(req.method === 'HEAD' ? undefined : '未找到文件'); }
});
server.on('error', error => {
  if (error.code !== 'EADDRINUSE') { console.error(`本机服务启动失败：${error.message}`); process.exitCode=1; return; }
  let failed = false;
  const fail = () => { if (failed) return; failed = true; console.error('端口 4179 已被其他服务或不同版本占用。请先关闭旧窗口后重试。'); process.exitCode=1; };
  const request = http.get(`${address}${identityPath}`, {timeout:1500}, response => {
    let body='';
    response.on('data', chunk => { body += chunk; if (body.length > 4096) { fail(); response.destroy(); request.destroy(); } });
    response.on('end', () => {
      if (failed) return;
      try {
        const other=JSON.parse(body);
        if (response.statusCode === 200 && other.appId === identity.appId && other.buildId === identity.buildId) {
          console.log(`相同版本已在运行，正在打开 ${address}。`); openBrowser(); return;
        }
      } catch {}
      fail();
    });
  });
  request.on('timeout', () => request.destroy());
  request.on('error', fail);
});
server.listen(4179, '127.0.0.1', () => {console.log(`标题检查已启动：${address}\n请保持此窗口打开；关闭窗口或按 Ctrl+C 停止。`);openBrowser();});
