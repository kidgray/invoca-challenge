import http from 'node:http';
import { createApp } from './http/app.js';

const port = Number(process.env['PORT'] ?? 3000);

http.createServer(createApp({})).listen(port, () => {
  console.log(`api listening on ${port}`);
});
