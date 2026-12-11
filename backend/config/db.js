/* ==========================================================================
   Config: MongoDB Connection Manager (Atlas / Local / Ephemeral Test DB)
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const config = require('./env');

let memoryServer = null;
let localWireServer = null;
let dbMode = 'disconnected';

async function startLocalTestDb() {
  const cacheDir = path.resolve(__dirname, '..', '.cache', 'mongodb-binaries');
  const hasCachedBinary =
    process.env.PREFER_MONGOMS === 'true' && fs.existsSync(cacheDir);

  if (hasCachedBinary) {
    try {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      memoryServer = await MongoMemoryServer.create({
        binary: { downloadDir: cacheDir },
        instance: { launchTimeout: 20000 }
      });
      dbMode = 'memory-mongodb';
      return memoryServer.getUri();
    } catch (err) {
      console.warn(`[DB] MongoMemoryServer failed (${err.message}); switching to local wire server.`);
    }
  }

  const { LocalMongoWireServer } = require('./localMongoWireServer');
  const persistFile =
    config.NODE_ENV === 'test'
      ? null
      : path.resolve(__dirname, '..', '.local-dev-db.bson');
  localWireServer = new LocalMongoWireServer({ persistPath: persistFile });
  const uri = await localWireServer.start();
  dbMode = 'local-mongodb-wire-dev';
  console.warn(
    `[DB] Running with local MongoDB wire-protocol dev server (${uri}). Set MONGODB_URI in .env for external MongoDB.`
  );
  return uri;
}

/**
 * Connect Mongoose to the configured MongoDB Atlas or local MongoDB instance.
 */
async function connectDB(overrideUri = null) {
  if (mongoose.connection.readyState === 1) {
    return { mode: dbMode, host: mongoose.connection.host };
  }

  let targetUri = overrideUri || config.MONGODB_URI;
  const shouldUseLocal =
    !overrideUri &&
    (config.USE_MEMORY_DB ||
      config.NODE_ENV === 'test' ||
      (config.ALLOW_MEMORY_DB_FALLBACK && config.hasPlaceholderUri(targetUri)));

  if (shouldUseLocal) {
    if (config.IS_PROD) {
      throw new Error('FATAL: Local ephemeral MongoDB fallback cannot run in production mode.');
    }
    targetUri = await startLocalTestDb();
  } else {
    if (config.hasPlaceholderUri(targetUri)) {
      throw new Error(
        'FATAL: MONGODB_URI is missing or still contains placeholder credentials.'
      );
    }
    dbMode = targetUri.startsWith('mongodb+srv://') ? 'mongodb-atlas' : 'mongodb';
  }

  mongoose.set('strictQuery', true);
  const connectOptions = {
    serverSelectionTimeoutMS: 10000
  };
  if (dbMode === 'local-mongodb-wire-dev') {
    connectOptions.directConnection = true;
  }

  const conn = await mongoose.connect(targetUri, connectOptions);
  console.log(`[DB] Connected (${dbMode}): ${conn.connection.host}/${conn.connection.name}`);
  return { mode: dbMode, host: conn.connection.host };
}

/**
 * Gracefully close Mongoose and stop any local dev/test MongoDB server.
 */
async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
  if (localWireServer) {
    await localWireServer.stop();
    localWireServer = null;
  }
  dbMode = 'disconnected';
}

function getDbStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    state: readyState === 1 ? 'connected' : readyState === 2 ? 'connecting' : 'disconnected',
    mode: dbMode
  };
}

module.exports = {
  connectDB,
  disconnectDB,
  getDbStatus
};
