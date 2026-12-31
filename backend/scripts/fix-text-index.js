// Rebuilds the text indexes of movies and series so a "language" such as Hindi is accepted.
//   npm run fix:text-index     safe to run twice; no documents are changed
import "dotenv/config";
import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import Series from "../models/Series.js";

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  mongoose.set("autoIndex", false); // this script decides which indexes are built
  await mongoose.connect(process.env.MONGO_URI);

  for (const Model of [Movie, Series]) {
    const [key, options] = Model.schema.indexes().find(([fields]) => Object.values(fields).includes("text"));
    const existing = await Model.collection.indexes().catch((error) => {
      if (error.codeName === "NamespaceNotFound") return []; // the collection does not exist yet
      throw error;
    });
    const old = existing.find((index) => index.textIndexVersion);

    if (old?.language_override === options.language_override) {
      console.log(`${Model.modelName}: already fixed`);
      continue;
    }
    if (old) await Model.collection.dropIndex(old.name);
    await Model.collection.createIndex(key, options);
    console.log(`${Model.modelName}: text index rebuilt`);
  }
};

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
