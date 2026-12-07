// What the Days screen's pure parts promise: the derived session estimate,
// auto-fill and clash finding. Run by test_days.py; prints what failed and
// exits 1.
const { load } = require( "./browser_code.js" );

const run = load();
const failures = [];
const check = ( name , ok ) => { if ( !ok ) failures.push( name ); };
const json = ( source ) => JSON.parse( run( "JSON.stringify(" + source + ")" ) );

run( `var base = function () {
  var doc = Days.estimate( Schema.example() );
  doc.budget.participants = 3;
  doc.budget.sessions_per_week = 0;
  doc.sessions[ 0 ].count = 2;
  doc.calendar.autofill = { start_date: "2026-12-07" , weekdays: [ 1 , 2 , 3 , 4 , 5 ] , slots: [ "09:00" , "13:00" ] , min_gap_days: 2 , per_day_max: 0 };
  return doc;
};
// Example ids are new on every call, so a draft goes back into the same doc.
var filled = function () { var doc = base(); return apply( doc , Days.autofill( doc , {} ) ); };
var apply = function ( doc , r ) { doc.calendar.participants = r.participants; doc.calendar.bookings = r.bookings; return doc; };` );

// The estimate.
const estimate = json( "base().sessions[ 0 ].estimate" );
check( "the estimate is the session's length, rounded up" , estimate.minutes === Math.ceil( estimate.outline.reduce( ( s , o ) => s + o.minutes , 0 ) - 0.05 ) );
check( "the outline lists every played step" , estimate.outline.length === 4 );
check( "normalise keeps the estimate" , json( "Schema.normalise( base() ).sessions[ 0 ].estimate" ).minutes === estimate.minutes );

// Auto-fill.
const plain = json( "Days.autofill( base() , {} )" );
const dates = ( r , label ) => r.bookings.filter( ( b ) => r.participants.find( ( p ) => p.id === b.participant ).label === label ).map( ( b ) => b.date ).sort();
check( "one participant per budget place" , plain.participants.map( ( p ) => p.label ).join() === "sub-01,sub-02,sub-03" );
check( "every visit booked" , plain.added === 6 && plain.unplaced === 0 );
const one = dates( plain , "sub-01" );
check( "visits keep the gap" , json( "Days.daysBetween( '" + one[ 0 ] + "' , '" + one[ 1 ] + "' )" ) >= 2 );
check( "only on allowed weekdays" , plain.bookings.every( ( b ) => json( "Days.weekday( '" + b.date + "' )" ) <= 5 ) );
check( "no clashes" , json( "Days.clashes( filled() ).size" ) === 0 );

const capped = json( "( function () { var d = base(); d.budget.sessions_per_week = 2; return Days.autofill( d , {} ); } )()" );
const perWeek = {};
capped.bookings.forEach( ( b ) => { const m = json( "Days.monday( '" + b.date + "' )" ); perWeek[ m ] = ( perWeek[ m ] || 0 ) + 1; } );
check( "the weekly cap holds" , Object.values( perWeek ).every( ( n ) => n <= 2 ) && capped.added === 6 );

const perDay = json( "( function () { var d = base(); d.calendar.autofill.per_day_max = 1; return Days.autofill( d , {} ); } )()" );
const byDay = {};
perDay.bookings.forEach( ( b ) => { byDay[ b.date ] = ( byDay[ b.date ] || 0 ) + 1; } );
check( "the daily cap holds" , Object.values( byDay ).every( ( n ) => n <= 1 ) );

// Filling again: kept bookings count, done ones survive a replace.
const again = json( "( function () { var d = filled(); return Days.autofill( d , {} ); } )()" );
check( "filling what is missing adds nothing when nothing is" , again.added === 0 && again.bookings.length === 6 );
const replaced = json( `( function () {
  var d = filled();
  d.calendar.bookings[ 0 ].status = "done";
  d.calendar.bookings[ 0 ].date = "2026-11-30";
  var r = Days.autofill( d , { replace: true } );
  return { added: r.added , total: r.bookings.length , kept: r.bookings.some( function ( b ) { return b.date === "2026-11-30" && b.status === "done"; } ) };
} )()` );
check( "replace keeps done visits and rebooks the rest" , replaced.kept && replaced.added === 5 && replaced.total === 6 );
check( "auto-fill needs a first day" , json( "( function () { var d = base(); d.calendar.autofill.start_date = ''; return Days.autofill( d , {} ).error; } )()" ) === "days.autofill_no_start" );

// The visit order: counts follow it, and auto-fill books in it.
run( `var ordered = function () {
  var doc = base();
  var extra = Schema.session( "Second" , doc.runs[ 0 ].id );
  doc.sessions.push( extra );
  var a = doc.sessions[ 0 ].id , b = extra.id;
  doc.order = [ a , b , a , b , b , "ses_gone" ];
  doc.budget.participants = 1;
  return Days.estimate( Schema.normalise( doc ) );
};` );
check( "the order drops sessions that do not exist" , json( "ordered().order.length" ) === 5 );
check( "counts follow the order" , json( "ordered().sessions.map( function ( s ) { return s.count; } )" ).join() === "2,3" );
check( "an empty order leaves the counts alone" , json( "( function () { var d = ordered(); d.order = []; d.sessions[ 0 ].count = 4; return Schema.normalise( d ).sessions[ 0 ].count; } )()" ) === 4 );
check( "planned visits are the order's length" , json( "Days.planned( ordered() )" ) === 5 );
const inOrder = json( `( function () {
  var d = ordered();
  var r = Days.autofill( d , {} );
  var names = {};
  d.sessions.forEach( function ( s , i ) { names[ s.id ] = i; } );
  return r.bookings.slice().sort( function ( x , y ) { return ( x.date + x.start ).localeCompare( y.date + y.start ); } ).map( function ( b ) { return names[ b.session ]; } ).join();
} )()` );
check( "auto-fill books visits in the order" , inOrder === "0,1,0,1,1" );
check( "without an order auto-fill books each session its count times in a row" , json( `( function () {
  var d = ordered(); d.order = []; d = Schema.normalise( d );
  var r = Days.autofill( d , {} );
  var names = {};
  d.sessions.forEach( function ( s , i ) { names[ s.id ] = i; } );
  return r.bookings.slice().sort( function ( x , y ) { return ( x.date + x.start ).localeCompare( y.date + y.start ); } ).map( function ( b ) { return names[ b.session ]; } ).join();
} )()` ) === "0,0,1,1,1" );

// Clashes and visit numbers.
run( `var two = base();
two.calendar.participants = [ Schema.participant( "sub-01" ) , Schema.participant( "sub-02" ) ];
two.calendar.bookings = [
  Schema.booking( "2026-12-08" , "09:00" , two.calendar.participants[ 0 ].id , two.sessions[ 0 ].id ),
  Schema.booking( "2026-12-08" , "09:10" , two.calendar.participants[ 1 ].id , two.sessions[ 0 ].id ),
  Schema.booking( "2026-12-01" , "09:00" , two.calendar.participants[ 0 ].id , two.sessions[ 0 ].id ),
];` );
check( "overlapping visits clash" , json( "Days.clashes( two ).size" ) === 2 );
check( "a cancelled visit clashes with nothing" , json( "( function () { two.calendar.bookings[ 1 ].status = 'cancelled'; var n = Days.clashes( two ).size; two.calendar.bookings[ 1 ].status = 'planned'; return n; } )()" ) === 0 );
check( "visits count in date order" , json( "Days.visit( two , two.calendar.bookings[ 0 ] )" ) === 2 && json( "Days.visit( two , two.calendar.bookings[ 2 ] )" ) === 1 );
check( "Validate flags the clash" , json( "Validate.check( two ).some( function ( p ) { return p.screen === 'days' && p.text === 'problems.booking_clash'; } )" ) );

if ( failures.length ) {
  console.log( failures.join( "\n" ) );
  process.exit( 1 );
}
