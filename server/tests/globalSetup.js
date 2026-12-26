import { startTestMongo } from '../src/database/devMongo.js';

export default async function setup({ provide }) {
  const mongo = await startTestMongo();
  provide('mongoUri', mongo.getUri());
  return () => mongo.stop();
}
