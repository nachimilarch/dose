import { config } from './config.js';
import { createApp } from './app.js';

createApp().listen(config.PORT, () => console.log(`DOSE API listening on :${config.PORT}`));
