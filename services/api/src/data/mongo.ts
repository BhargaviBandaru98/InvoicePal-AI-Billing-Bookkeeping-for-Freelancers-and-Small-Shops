import mongoose from 'mongoose';

export async function connectMongo(uri: string): Promise<typeof mongoose> {
  // Fail fast on start-up instead of buffering queries while the database is unreachable.
  mongoose.set('bufferCommands', false);
  mongoose.set('strictQuery', true);
  return mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
}

export async function pingMongo(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected');
  await db.admin().command({ ping: 1 });
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
