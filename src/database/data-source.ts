import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { loadConfigOrExit } from '../config/app-config';
import { buildDataSourceOptions } from './database-options';

/** Used only by the TypeORM CLI (`npm run migration:run`, `migration:revert`). */
export default new DataSource(buildDataSourceOptions(loadConfigOrExit()));
