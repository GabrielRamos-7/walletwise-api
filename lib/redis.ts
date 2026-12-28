import "dotenv/config"

import { createClient } from 'redis';

if(!process.env.REDIS_URL) {
    throw new Error('Missing REDIS_URL environment variable');
}

const redisClient = createClient({
    url: process.env.REDIS_URL,
});

redisClient.on('error', err => console.log('Redis Client Error', err));

// Not awaited: the API starts, and serves from the database, with Redis down.
// The client keeps retrying on its own.
redisClient.connect().catch(err => console.log('Redis Client Error', err));

export default redisClient;



