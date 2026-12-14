const assert = require('node:assert/strict');
const { shouldWarnCommunityUpload } = require('../src/matching/community-warning');
assert.equal(shouldWarnCommunityUpload({ matchScore: 100, matchDetails: { score: 100, warnings: [] } }), false);
assert.equal(shouldWarnCommunityUpload({ matchScore: 100, matchDetails: { score: 100, warnings: ['⚠️ Videócím eltér: Breaking Bad S02E01'] } }), true);
assert.equal(shouldWarnCommunityUpload({ matchScore: 100, yearVerified: false }), true);
assert.equal(shouldWarnCommunityUpload({ matchScore: 82, matchDetails: { score: 82, warnings: [] } }), true);
console.log('Community upload warning tests passed');
