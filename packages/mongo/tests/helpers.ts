import { MongoClient } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";

export async function startMongo() {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = await MongoClient.connect(rs.getUri());
  return {
    client,
    db: client.db("test"),
    async stop() {
      await client.close();
      await rs.stop();
    },
  };
}
