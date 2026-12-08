// What Patch.diff (static/js/patch.js) promises: its ops turn the old
// document into the new one, and a small edit is a small patch. Run by
// test_patch.py; prints what failed and exits 1.
const { load } = require( "./browser_code.js" );

const run = load();
const failures = [];
const check = ( name , ok ) => { if ( !ok ) failures.push( name ); };
const json = ( source ) => JSON.parse( run( "JSON.stringify(" + source + ")" ) );

run( `var before = JSON.parse( JSON.stringify( Days.estimate( Schema.example() ) ) );
var round = function ( change ) {
  var after = JSON.parse( JSON.stringify( before ) );
  change( after );
  var ops = Patch.diff( before , after );
  return { ops: ops , same: JSON.stringify( Patch.apply( before , ops ) ) === JSON.stringify( after ) };
};` );

const rename = json( "round( function ( doc ) { doc.sessions[ 0 ].name = 'Renamed/with~marks'; } )" );
check( "a rename comes back the same" , rename.same );
check( "a rename is one replace" , rename.ops.length === 1 && rename.ops[ 0 ].op === "replace" && rename.ops[ 0 ].path === "/sessions/0/name" );
check( "keys with / and ~ are escaped" , json( "Patch.diff( { 'a/b~': 1 } , { 'a/b~': 2 } )" )[ 0 ].path === "/a~1b~0" );

check( "nothing changed is no ops" , json( "Patch.diff( before , JSON.parse( JSON.stringify( before ) ) )" ).length === 0 );
check( "an added step comes back the same" , json( "round( function ( doc ) { doc.sessions[ 0 ].steps.splice( 1 , 0 , { id: 'st_new' , kind: 'break' } ); } )" ).same );
check( "a removed run comes back the same" , json( "round( function ( doc ) { doc.runs.shift(); } )" ).same );
check( "a moved session comes back the same" , json( "round( function ( doc ) { doc.sessions.push( doc.sessions.shift() ); doc.sessions.push( { id: 'ses_x' , name: 'x' , steps: [] } ); } )" ).same );
check( "a deleted key comes back the same" , json( "round( function ( doc ) { delete doc.notes; doc.extra = { a: [ 1 , 2 ] }; } )" ).same );
check( "a changed type comes back the same" , json( "round( function ( doc ) { doc.order = null; doc.meta = [ 1 ]; } )" ).same );
const added = json( "round( function ( doc ) { doc.lists[ 0 ].items.push( { id: 'i_new' , cells: {} } ); } )" );
check( "an appended item is one add" , added.same && added.ops.length === 1 && added.ops[ 0 ].op === "add" );

if ( failures.length ) {
  console.log( failures.join( "\n" ) );
  process.exit( 1 );
}
