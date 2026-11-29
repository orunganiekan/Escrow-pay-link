// Import this FIRST in scripts: ES modules evaluate imports in order, and
// src/server/stellar/config.ts reads STELLAR_* variables at import time.
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local", quiet: true });
loadEnv({ path: ".env", quiet: true });
