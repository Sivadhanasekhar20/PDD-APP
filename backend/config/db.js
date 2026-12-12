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

function encodeCredentialComponent(value) {
  return String(value).replace(/%[0-9A-Fa-f]{2}|./gs, (token) => {
    if (token.length === 3 && token[0] === '%') return token;
    if (/^[A-Za-z0-9\-_.!~*'()]$/.test(token)) return token;
    return encodeURIComponent(token);
  });
}

function sanitizeMongoUri(rawUri) {
  let uri = String(rawUri || '').trim();
  if (!uri) return '';

  if (/^MONGODB_URI\s*=\s*["']?mongodb/i.test(uri)) {
    uri = uri.replace(/^MONGODB_URI\s*=\s*/i, '').trim();
  }

  if (
    (uri.startsWith('"') && uri.endsWith('"')) ||
    (uri.startsWith("'") && uri.endsWith("'"))
  ) {
    uri = uri.slice(1, -1).trim();
  }

  const match = uri.match(
    /^(mongodb(?:\+srv)?:\/\/)([^:@\s/][^:]*)?:(.+)@([A-Za-z0-9.-]+(?::\d+)?(?:,[A-Za-z0-9.-]+(?::\d+)?)*)((?:\/[^?@]*)?(?:\?[^@]*)?)$/i
  );
  if (match) {
    const [, scheme, userPart, passPart, hostsPart, suffixPart] = match;
    const encodedUser = userPart ? encodeCredentialComponent(userPart) : '';
    const encodedPass = encodeCredentialComponent(passPart);
    return `${scheme}${encodedUser}:${encodedPass}@${hostsPart}${suffixPart || ''}`;
  }

  return uri;
}

function extractUriDbName(uri) {
  const withoutScheme = String(uri || '').replace(/^mongodb(?:\+srv)?:\/\//i, '');
  const withoutQuery = withoutScheme.split('?')[0];
  const atIdx = withoutQuery.lastIndexOf('@');
  const hostAndPath = atIdx >= 0 ? withoutQuery.slice(atIdx + 1) : withoutQuery;
  const slashIdx = hostAndPath.indexOf('/');
  if (slashIdx < 0) return '';
  return hostAndPath.slice(slashIdx + 1).trim();
}

function describeMongoUriShape(uri) {
  const raw = String(uri || '').trim();
  const schemeMatch = raw.match(/^(mongodb(?:\+srv)?):\/\//i);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : 'invalid-scheme';
  const body = schemeMatch ? raw.slice(schemeMatch[0].length) : '';
  const beforeQuery = body.split('?')[0];
  const atCount = (beforeQuery.match(/@/g) || []).length;
  const lastAt = beforeQuery.lastIndexOf('@');
  const hostSegment = (lastAt >= 0 ? beforeQuery.slice(lastAt + 1) : beforeQuery).split('/')[0];
  const cleanHost = hostSegment.split(',')[0].split(':')[0];
  const hostDots = cleanHost ? cleanHost.split('.').length : 0;
  const hasMongoDomain = /\.mongodb(?:-dev)?\.net$/i.test(cleanHost);
  const dbName = extractUriDbName(raw) || '(default)';
  return `scheme=${scheme}, authAtCount=${atCount}, hostSegments=${hostDots}, mongoAtlasDomain=${hasMongoDomain}, db=${dbName}`;
}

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
    targetUri = sanitizeMongoUri(targetUri);
    dbMode = targetUri.startsWith('mongodb+srv://') ? 'mongodb-atlas' : 'mongodb';
  }

  mongoose.set('strictQuery', true);
  const connectOptions = {
    serverSelectionTimeoutMS: 10000
  };
  if (dbMode === 'local-mongodb-wire-dev') {
    connectOptions.directConnection = true;
  } else if (!extractUriDbName(targetUri)) {
    connectOptions.dbName = 'gravity_health';
  }

  try {
    const conn = await mongoose.connect(targetUri, connectOptions);
    console.log(`[DB] Connected (${dbMode}): ${conn.connection.host}/${conn.connection.name}`);
    return { mode: dbMode, host: conn.connection.host };
  } catch (err) {
    if (!shouldUseLocal) {
      console.error('[DB Config Diagnostics]', describeMongoUriShape(targetUri));
    }
    throw err;
  }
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
  getDbStatus,
  sanitizeMongoUri,
  extractUriDbName,
  describeMongoUriShape
};
