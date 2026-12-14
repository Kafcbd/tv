'use strict';
const matching=require('./matching/index.cjs');
const sourceSelection=require('./source-selection.cjs');
const {normalizeText,normalizeYear}=require('./matching/normalize.cjs');
const {shouldWarnCommunityUpload}=require('./matching/community-warning.cjs');
const {createSourcePageContext}=require('./matching/source-page.cjs');
const {formatStreamTitle}=require('./formatters/stream-title.cjs');
module.exports={...matching,...sourceSelection,normalizeText,normalizeYear,shouldWarnCommunityUpload,createSourcePageContext,formatStreamTitle};
