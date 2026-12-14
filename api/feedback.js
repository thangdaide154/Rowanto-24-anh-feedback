const OWNER = process.env.GITHUB_OWNER || 'thangdaide154';
const REPO = process.env.GITHUB_REPO || 'Rowanto-24-anh-feedback';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const SAFE_IMAGE_PATH = /^Anh\/[^\\/:*?"<>|\r\n]+\/[^\\/:*?"<>|\r\n]+\.(webp|png|jpe?g|gif)$/i;

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Pin');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, data) {
  setCors(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function parseDataJs(raw) {
  const jsonText = raw.replace(/^\s*window\.ROWANTO_FEEDBACKS\s*=\s*/, '').replace(/;\s*$/, '');
  const parsed = JSON.parse(jsonText);
  if (!Array.isArray(parsed)) throw new Error('Invalid data.js format');
  return parsed;
}

function validateImagePath(p) {
  return typeof p === 'string' && !p.includes('..') && SAFE_IMAGE_PATH.test(p);
}

async function ghFetch(path, token, options = {}) {
  const headers = Object.assign({
    'Accept': 'application/vnd.github+json',
    'Authorization': 'Bearer ' + token,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Rowanto-Feedback-Vercel-Proxy'
  }, options.headers || {});

  const res = await fetch('https://api.github.com' + path, Object.assign({}, options, { headers }));
  if (!res.ok) {
    let msg = res.status + ' ' + res.statusText;
    try {
      const err = await res.json();
      if (err && err.message) msg = err.message;
    } catch (_) {}
    const error = new Error(msg);
    error.statusCode = res.status;
    throw error;
  }
  return res;
}

async function fetchLatestItems(token) {
  const res = await ghFetch(`/repos/${OWNER}/${REPO}/contents/data.js?ref=${BRANCH}&t=${Date.now()}`, token, {
    headers: { 'Accept': 'application/vnd.github.raw' }
  });
  return parseDataJs(await res.text());
}

async function commitToGitHub(token, { upserts = [], deletes = [], message }) {
  const refRes = await ghFetch(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`, token);
  const refData = await refRes.json();
  const latestCommitSha = refData.object.sha;

  const commitRes = await ghFetch(`/repos/${OWNER}/${REPO}/git/commits/${latestCommitSha}`, token);
  const commitData = await commitRes.json();
  const baseTreeSha = commitData.tree.sha;

  const tree = [];
  for (const file of upserts) {
    const blobRes = await ghFetch(`/repos/${OWNER}/${REPO}/git/blobs`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: file.base64, encoding: 'base64' })
    });
    const blob = await blobRes.json();
    tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (const delPath of deletes) {
    tree.push({ path: delPath, mode: '100644', type: 'blob', sha: null });
  }

  const treeRes = await ghFetch(`/repos/${OWNER}/${REPO}/git/trees`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_tree: baseTreeSha, tree })
  });
  const newTree = await treeRes.json();

  const newCommitRes = await ghFetch(`/repos/${OWNER}/${REPO}/git/commits`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, tree: newTree.sha, parents: [latestCommitSha] })
  });
  const newCommit = await newCommitRes.json();

  await ghFetch(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: newCommit.sha })
  });

  return newCommit.sha;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.statusCode = 204;
    res.end();
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    return sendJson(res, 503, {
      ok: false,
      unconfigured: true,
      error: 'Chưa cấu hình biến môi trường GITHUB_TOKEN trên máy chủ (Netlify/Vercel).'
    });
  }

  const adminPin = process.env.ADMIN_PIN || '';

  if (req.method === 'GET') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const imgParam = (req.query && req.query.img) || reqUrl.searchParams.get('img') || '';
    if (imgParam) {
      let decodedImg = imgParam;
      try { decodedImg = decodeURIComponent(imgParam); } catch (_) {}
      if (!validateImagePath(decodedImg)) {
        return sendJson(res, 400, { ok: false, error: 'Đường dẫn ảnh không hợp lệ.' });
      }
      try {
        const apiPath = '/repos/' + OWNER + '/' + REPO + '/contents/' + decodedImg.split('/').map(encodeURIComponent).join('/') + '?ref=' + BRANCH + '&t=' + Date.now();
        const ghRes = await ghFetch(apiPath, token, { headers: { 'Accept': 'application/vnd.github.raw' } });
        const buf = Buffer.from(await ghRes.arrayBuffer());
        const ext = decodedImg.split('.').pop().toLowerCase();
        const mime = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' }[ext] || 'application/octet-stream';
        setCors(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.end(buf);
        return;
      } catch (err) {
        return sendJson(res, err.statusCode || 404, { ok: false, error: err.message });
      }
    }
    try {
      const items = await fetchLatestItems(token);
      return sendJson(res, 200, { ok: true, requiresPin: Boolean(adminPin), items });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  if (adminPin) {
    const providedPin = String(req.headers['x-admin-pin'] || '');
    if (providedPin !== adminPin) {
      return sendJson(res, 401, { ok: false, error: 'Sai mã PIN quản trị.' });
    }
  }

  try {
    const body = await readBody(req);
    const { action, item, originalId, originalPath, imageBase64 } = body;

    if (!['add', 'edit', 'replace', 'delete'].includes(action)) {
      return sendJson(res, 400, { ok: false, error: 'Hành động không hợp lệ.' });
    }

    const items = await fetchLatestItems(token);
    const upserts = [];
    const deletes = [];
    let commitMsg = '';

    if (action === 'add') {
      if (!item || !validateImagePath(item.imagePath) || !imageBase64) {
        return sendJson(res, 400, { ok: false, error: 'Thiếu ảnh hợp lệ hoặc thông tin feedback.' });
      }
      const cleanItem = {
        id: String(item.id || '').trim(),
        group: String(item.group || item.id || '').trim(),
        topic: String(item.topic || '').trim(),
        types: String(item.types || '').trim(),
        problem: String(item.problem || '').trim(),
        solution: String(item.solution || '').trim(),
        imagePath: item.imagePath,
        imageName: String(item.imageName || item.imagePath.split('/').pop()).trim()
      };
      items.push(cleanItem);
      upserts.push({ path: cleanItem.imagePath, base64: imageBase64 });
      commitMsg = `Add feedback ${cleanItem.id}: ${cleanItem.imageName}`;
    } else if (action === 'edit' || action === 'replace') {
      const targetIdx = items.findIndex(it => it.id === originalId && it.imagePath === originalPath);
      const idx = targetIdx !== -1 ? targetIdx : items.findIndex(it => it.id === originalId);
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Không tìm thấy dòng cần cập nhật.' });
      }
      const oldItem = items[idx];
      let finalPath = oldItem.imagePath;
      let finalName = oldItem.imageName;

      if (imageBase64) {
        if (!item || !validateImagePath(item.imagePath)) {
          return sendJson(res, 400, { ok: false, error: 'Đường dẫn ảnh mới không hợp lệ.' });
        }
        finalPath = item.imagePath;
        finalName = String(item.imageName || finalPath.split('/').pop()).trim();
        upserts.push({ path: finalPath, base64: imageBase64 });
        if (oldItem.imagePath && oldItem.imagePath !== finalPath) {
          const usedElsewhere = items.some((it, i) => i !== idx && it.imagePath === oldItem.imagePath);
          if (!usedElsewhere) deletes.push(oldItem.imagePath);
        }
      }

      items[idx] = {
        id: String(item.id || oldItem.id).trim(),
        group: String(item.group || item.id || oldItem.group).trim(),
        topic: String(item.topic || '').trim(),
        types: String(item.types || '').trim(),
        problem: String(item.problem || '').trim(),
        solution: String(item.solution || '').trim(),
        imagePath: finalPath,
        imageName: finalName
      };
      commitMsg = action === 'replace' ? `Update image for feedback ${items[idx].id}` : `Update feedback ${items[idx].id}`;
    } else if (action === 'delete') {
      const targetIdx = items.findIndex(it => it.id === originalId && it.imagePath === originalPath);
      const idx = targetIdx !== -1 ? targetIdx : items.findIndex(it => it.id === originalId);
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Không tìm thấy dòng cần xóa.' });
      }
      const removed = items.splice(idx, 1)[0];
      const usedElsewhere = items.some(it => it.imagePath === removed.imagePath);
      if (!usedElsewhere && removed.imagePath && validateImagePath(removed.imagePath)) {
        deletes.push(removed.imagePath);
      }
      commitMsg = `Delete feedback ${removed.id}`;
    }

    const dataJs = 'window.ROWANTO_FEEDBACKS = ' + JSON.stringify(items, null, 4) + ';\n';
    upserts.push({ path: 'data.js', base64: Buffer.from(dataJs, 'utf8').toString('base64') });

    const commitSha = await commitToGitHub(token, { upserts, deletes, message: commitMsg });
    return sendJson(res, 200, { ok: true, commitSha, items });
  } catch (err) {
    return sendJson(res, err.statusCode || 500, { ok: false, error: err.message });
  }
};
