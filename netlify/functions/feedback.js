const handler = require('../../api/feedback');

exports.handler = async function (event) {
  const headers = {};
  let rawBody = event.body || '';
  if (event.isBase64Encoded && rawBody) {
    rawBody = Buffer.from(rawBody, 'base64').toString('utf8');
  }

  const req = {
    method: event.httpMethod,
    url: event.rawUrl || ('/?' + (event.rawQuery || '')),
    query: event.queryStringParameters || {},
    headers: event.headers || {},
    body: rawBody
  };

  let bodyOut = '';
  let isBase64 = false;
  const res = {
    statusCode: 200,
    setHeader(k, v) {
      headers[k] = v;
    },
    end(chunk) {
      if (Buffer.isBuffer(chunk)) {
        bodyOut = chunk.toString('base64');
        isBase64 = true;
      } else {
        bodyOut = chunk ? String(chunk) : '';
      }
    }
  };

  await handler(req, res);

  return {
    statusCode: res.statusCode,
    headers,
    body: bodyOut,
    isBase64Encoded: isBase64
  };
};
