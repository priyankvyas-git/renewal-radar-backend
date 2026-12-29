import config from './prisma.config';

/** Used by `npm test`, so migrations go to the test database and never to the real one. */
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL to an empty test database before running the tests.');

export default { ...config, datasource: { url } };
