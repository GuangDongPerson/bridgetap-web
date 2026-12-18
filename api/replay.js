import {handleReplay} from '../publish.js';

export default {
  fetch(request) {
    return handleReplay(request);
  },
};
