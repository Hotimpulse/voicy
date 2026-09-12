import { app } from 'electron';
import { bootstrap } from './app/bootstrap';

app
  .whenReady()
  .then(bootstrap)
  .catch((error) => {
    console.error('Failed to start Voicy', error);
    app.quit();
  });
