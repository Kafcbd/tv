const assert = require('node:assert/strict');
const { shouldWarnCommunityUpload } = require('../src/matching/community-warning');
const page = { title: 'Totál szívás S01E01', verified: true };
assert.equal(shouldWarnCommunityUpload({ sourcePage: page, embed: { title: 'Totál szívás' } }), false);
assert.equal(shouldWarnCommunityUpload({ sourcePage: page }), false);
assert.equal(shouldWarnCommunityUpload({ sourcePage: page, embed: { title: 'Breaking Bad S01E01' } }), true);
assert.equal(shouldWarnCommunityUpload({ sourcePage: { ...page, verified: false } }), true);
assert.equal(shouldWarnCommunityUpload({ yearVerified: false, sourcePage: page }), true);
assert.equal(shouldWarnCommunityUpload({ sourcePage: page, matchDetails: { warnings: ['embed title mismatch'] } }), true);
assert.equal(shouldWarnCommunityUpload({ matchScore: undefined, sourcePage: page }), false);

assert.equal(shouldWarnCommunityUpload({ matchDetails: { titleSource: 'sourcePage', warnings: [] } }), false,
  'a centrally verified source page must not get a generic community warning');
assert.equal(shouldWarnCommunityUpload({ matchDetails: { titleSource: 'embed', warnings: [] } }), true,
  'a stream matched only through its embed must remain visibly unverified');
assert.equal(shouldWarnCommunityUpload({ matchDetails: { titleSource: 'sourcePage', warnings: ['embed title mismatch'] } }), true,
  'a verified source page with a concrete embed mismatch must still warn');
console.log('Community upload warning tests passed');
