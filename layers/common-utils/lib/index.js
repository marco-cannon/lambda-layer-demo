// Our own shared code, shipped in the layer (not in each function).
// It depends on dayjs, which ships in the same layer.
const dayjs = require('dayjs');
const { greeting } = require('./greeting');

module.exports = {
  greet: (name) => `${greeting}, ${name}!`,
  formatDate: (d) => dayjs(d).format('YYYY-MM-DD HH:mm:ss'),
  layerInfo: () => ({
    module: 'common-utils',
    version: require('./package.json').version,
    greetingLoadedFrom: require.resolve('./greeting'),
  }),
};
