// Test-only env so config/env.js validates without a real .env file or database.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/unused-in-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789';
// A fixed key for tests only (32 bytes, base64). Never a real one.
process.env.SECRETS_ENC_KEY = Buffer.from('test-secrets-enc-key-0123456789!').toString('base64');
