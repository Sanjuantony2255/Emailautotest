// Serves the built site and the API from one process: npm run build && npm start
import 'dotenv/config';
import express from 'express';
import { createApp } from './server/app.js';

const port = process.env.PORT || 3000;
const host = process.env.HOST || 'localhost';

const server = express();
server.use(express.static('dist'));
server.use(createApp());
server.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`RecruitMail running on http://${host}:${port}`);
});
