// Loaded before every test file (see "test" in package.json), so no import can read the normal settings first.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/ems_test';
process.env.JWT_SECRET = 'test-secret';
process.env.AI_API_KEY = '';
process.env.GROQ_API_KEY = '';
process.env.EMAIL_USER = '';
