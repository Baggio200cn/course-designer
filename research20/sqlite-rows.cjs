'use strict';
// Node 22.12 ships the synchronous SQLite API without StatementSync.iterate.
// Both reads are filtered by the authorized scope and ordered by sequence.
module.exports=function rows(statement,scope){
 return typeof statement.iterate==='function'?statement.iterate(scope):statement.all(scope);
};
