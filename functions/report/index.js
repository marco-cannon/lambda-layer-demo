// A second function reusing the same layer, plus a peek at how Node finds it.
const fs = require('fs');
const dayjs = require('dayjs'); // third-party dep, provided by the layer
const { formatDate } = require('common-utils');

exports.handler = async () => {
  const nextYear = dayjs().add(1, 'year').startOf('year');
  return {
    daysUntilNewYear: nextYear.diff(dayjs(), 'day'),
    generatedAt: formatDate(new Date()),
    resolvedFrom: {
      dayjs: require.resolve('dayjs'),
      'common-utils': require.resolve('common-utils'),
    },
    modulesInOpt: fs.readdirSync('/opt/nodejs/node_modules'),
    NODE_PATH: process.env.NODE_PATH,
  };
};
