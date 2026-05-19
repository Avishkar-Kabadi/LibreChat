'use strict';

/**
 * @file index.js
 * @description Public re-export barrel for Masking services.
 * @module services/Masking
 */

const cryptoService = require('./crypto.service');
const detectorService = require('./detector.service');
const tokenVaultService = require('./tokenVault.service');
const maskingService = require('./masking.service');

module.exports = {
  ...cryptoService,
  ...detectorService,
  ...tokenVaultService,
  ...maskingService,
};
