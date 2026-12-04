// Note: this function has NO node_modules. Everything comes from layers in /opt.
const { greet, formatDate, layerInfo } = require('common-utils');

exports.handler = async (event = {}) => ({
  message: greet(event.name ?? 'team'),
  at: formatDate(new Date()),
  layer: layerInfo(),
});
