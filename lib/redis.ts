import "dotenv/config"

import { createClient } from 'redis';

if(!process.env.REDIS_URL) {
    throw new Error('Missing REDIS_URL environment variable');
}

const redisClient = createClient({
    url: process.env.REDIS_URL,
});

redisClient.on('error', err => console.log('Redis Client Error', err));

await redisClient.connect();

export default redisClient;



