const handler = require('../../api/feedback');

exports.handler = async function (event) {
  const headers = {};
  let rawBody = event.body || '';
  if (event.isBase64Encoded && rawBody) {
    rawBody = Buffer.from(rawBody, 'base64').toString('utf8');
  }

  const req = {
    method: event.httpMethod,
    headers: event.headers || {},
    body: rawBody
  };

  const res = {
    statusCode: 200,
    _body: '',
    setHeader(k, v) {
      headers[k] = v;
    },
    end(chunk) {
      this._body = chunk ? String(chunk) : '';
    }
  };

  await handler(req, res);

  return {
    statusCode: res.statusCode,
    headers,
    body: res._body
  };
};
