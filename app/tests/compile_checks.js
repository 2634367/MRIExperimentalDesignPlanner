// What compile.js promises, checked against the real code and the example
// study. Run by test_compile.py; prints what failed and exits 1.
const fs = require( "fs" );
const path = require( "path" );
const { load } = require( "./browser_code.js" );

const run = load();
const study = fs.readFileSync( path.join( __dirname , ".." , ".." , "misc" , "inner-speech-v4.json" ) , "utf8" );
run( "var doc = Schema.normalise(" + study + "); var X = { id: 'x' };" );
const failures = [];
const check = ( name , ok ) => { if ( !ok ) failures.push( name ); };
const shown = ( plan ) => plan.segments.filter( ( s ) => s.kind !== "instructions" );

// Blocks.
const fullRun = run( "var fullRun = doc.runs.find( ( r ) => r.blocks.length > 1 ); Compile.runPlans( doc , X , fullRun.id , { seed: 7 } )[ 0 ]" );
const pilot = run( "Compile.runPlans( doc , X , fullRun.id , { seed: 7 , blocks: 1 } )[ 0 ]" );
check( "every phase knows its block" , shown( fullRun ).filter( ( s ) => s.kind === "phase" ).every( ( s ) => Number.isInteger( s.block ) ) );
check( "a whole run is not marked pilot" , fullRun.pilot_blocks === undefined );
check( "a pilot says so" , pilot.pilot_blocks === 1 );
check( "a pilot is shorter" , pilot.total_seconds < fullRun.total_seconds );
check( "a pilot plays only its blocks" , shown( pilot ).filter( ( s ) => s.kind === "phase" ).every( ( s ) => s.block === 0 ) );
const firstTrials = ( plan , n ) => shown( plan ).filter( ( s ) => s.kind === "phase" ).slice( 0 , n ).map( ( s ) => [ s.item , s.duration ] );
const trialsInPilot = shown( pilot ).filter( ( s ) => s.kind === "phase" ).length;
check( "a pilot starts with the whole run's own trials" , JSON.stringify( firstTrials( pilot , trialsInPilot ) ) === JSON.stringify( firstTrials( fullRun , trialsInPilot ) ) );

// Visits.
const session = "doc.sessions.find( ( s ) => s.steps.some( ( st ) => st.kind === 'run' ) )";
const byPosition = run( "Compile.sessionPlans( doc , X , " + session + ".id , { seed: 7 } )" );
const third = run( "Compile.sessionPlans( doc , X , " + session + ".id , { seed: 7 , visit: 3 } )" );
check( "without a visit, the session's place in the design" , byPosition[ 0 ].run.label.startsWith( "ses-01_" ) && byPosition[ 0 ].visit === 1 );
check( "a visit is the ses- label" , third.every( ( p ) => p.run.label.startsWith( "ses-03_" ) && p.visit === 3 ) );

// Seen items.
const itemsOf = ( plans ) => plans.flatMap( ( p ) => p.segments.map( ( s ) => s.item ).filter( Boolean ) );
const first = itemsOf( run( "Compile.runPlans( doc , X , fullRun.id , { seed: 7 } )" ) );
run( "var seenOnce = new Set( " + JSON.stringify( first ) + " );" );
const next = itemsOf( run( "Compile.runPlans( doc , X , fullRun.id , { seed: 8 , seen: seenOnce } )" ) );
const overlap = next.filter( ( id ) => first.includes( id ) ).length;
const without = itemsOf( run( "Compile.runPlans( doc , X , fullRun.id , { seed: 8 } )" ) ).filter( ( id ) => first.includes( id ) ).length;
check( "seen items are avoided while unseen ones remain" , overlap < without );
const everything = run( "var all = new Set( doc.lists.flatMap( ( l ) => l.items.map( ( i ) => i.id ) ) ); Compile.runPlans( doc , X , fullRun.id , { seed: 8 , seen: all } )[ 0 ]" );
check( "a list with nothing unseen repeats and warns" , everything.warnings.some( ( w ) => w.kind === "seen_before" ) && shown( everything ).some( ( s ) => s.item ) );

// Steps switched off.
const offSession = "var off = JSON.parse( JSON.stringify( doc ) ); var ses = off.sessions.find( ( s ) => s.steps.filter( ( st ) => st.kind === 'run' ).length > 1 ); ";
const runsWith = run( offSession + "Compile.sessionPlans( off , X , ses.id , { seed: 7 } ).length" );
const lengthWith = run( "Timing.session( off , ses ).seconds.mean" );
run( "ses.steps.find( ( st ) => st.kind === 'run' ).enabled = false;" );
check( "a step switched off does not play" , run( "Compile.sessionPlans( off , X , ses.id , { seed: 7 } ).length" ) === runsWith - 1 );
check( "a step switched off takes no time" , run( "Timing.session( off , ses ).seconds.mean" ) < lengthWith );
check( "a step survives being switched off" , run( "Schema.normalise( off ).sessions.find( ( s ) => s.id === ses.id ).steps.some( ( st ) => st.enabled === false )" ) );
check( "a step is on unless switched off" , run( "Schema.normalise( { name: 'x' , sessions: [ { steps: [ { kind: 'break' } ] } ] } ).sessions[ 0 ].steps[ 0 ].enabled" ) === true );

// Answer balance.
run( `
  var two = Schema.blank( 'two' );
  var list = Schema.list( 'L' );
  list.columns = [ Schema.column( 'Answer' , 'text' , [] ) ];
  for ( var i = 0; i < 400; i += 1 ) list.items.push( Object.assign( Schema.item( { answer: i % 2 ? 'no' : 'yes' } ) , {} ) );
  two.lists.push( list );
  var tt = Schema.trialType( 'T' );
  tt.list = list.id; tt.balance_by = 'answer'; tt.phases = [ Schema.phase( 'p' , Schema.duration( 'fixed' , 1 ) , [] ) ];
  two.trial_types.push( tt );
  var picks = ( pct , seed ) => {
    tt.balance_pct = pct;
    var picker = Compile.picker( two , Compile.rng( seed ) );
    var out = [];
    for ( var n = 0; n < 100; n += 1 ) out.push( picker.pick( tt ).item.values.answer );
    return out;
  };
` );
const yes = ( pct , seed ) => run( "picks( " + pct + " , " + seed + " ).filter( ( a ) => a === 'yes' ).length" );
check( "50% stays even" , yes( 50 , 1 ) === 50 );
check( "70% gives the first value 70%" , Math.abs( yes( 70 , 1 ) - 70 ) <= 1 );
check( "100% gives only the first value" , yes( 100 , 1 ) === 100 );
check( "0% gives none of the first value" , yes( 0 , 1 ) === 0 );
check( "an uneven share is not a fixed pattern" , run( "picks( 70 , 1 ).join() !== picks( 70 , 2 ).join()" ) );
check( "two values are found, first as listed" , run( "Compile.balancePair( tt , list.items ).join()" ) === "yes,no" );

// Measures.
run( `
  var m = Schema.blank( 'm' );
  var mt = Schema.trialType( 'T' );
  mt.phases = [ Object.assign( Schema.phase( 'p' , Schema.duration( 'fixed' , 2 ) , [] ) , { modelled: true } ) ];
  m.trial_types.push( mt );
  var mr = Schema.run( 'R' , mt.id );
  mr.blocks[ 0 ].mix[ 0 ].count = 40;
  m.runs.push( mr );
` );
const packed = run( "mt.phases.push( Schema.phase( 'gap' , Schema.duration( 'fixed' , 1 ) , [] ) ); Efficiency.run( m , mr , 1 )" );
const apart = run( "mt.phases[ 1 ].duration.value = 30; Efficiency.run( m , mr , 1 )" );
check( "trials close together stack" , packed.stacking > 1.5 );
check( "trials far apart do not stack" , Math.abs( apart.stacking - 1 ) < 0.05 );
check( "a packed run holds its signal up" , packed.sustain > 0.7 );
check( "a sparse run falls back between trials" , apart.sustain < packed.sustain );
check( "a geometric wait has a last rung" , Math.abs( run( "Timing.anticipatable( Object.assign( Schema.duration( 'geometric' , 2 , 4 ) , { p: 0.5 } ) , 1 )" ) - 1 / 7 ) < 1e-9 );
check( "only a geometric wait has one" , run( "Timing.anticipatable( Schema.duration( 'fixed' , 2 ) , 1 )" ) === null );

// Sound.
run( `
  var snd = Schema.blank( 'snd' );
  var wavOf = ( c , seconds ) => ( { id: c.repeat( 64 ) , name: 'clip ' + c , ext: 'wav' , mime: 'audio/wav' , seconds: seconds , rate: 48000 , channels: 1 , size: 9 } );
  snd.media = [ wavOf( 'a' , 0.5 ) , wavOf( 'b' , 3 ) , { id: 'c'.repeat( 64 ) , name: 'pic' , ext: 'png' , w: 4 , h: 3 } ];
  var sl = Schema.list( 'L' );
  sl.columns = [ Schema.column( 'Word' , 'text' ) , Schema.column( 'Clip' , 'sound' , [ 'word' ] ) ];
  sl.items = [ Schema.item( { word: 'x' , clip: 'a'.repeat( 64 ) } ) , Schema.item( { word: 'y' , clip: 'b'.repeat( 64 ) } ) , Schema.item( { word: 'z' , clip: '' } ) ];
  snd.lists.push( sl );
  var st = Schema.trialType( 'T' );
  st.list = sl.id; st.order = 'sequential';
  st.phases = [
    Schema.phase( 'hear' , Schema.duration( 'fixed' , 2 ) , [ Schema.textLayer( '{word}' ) , Schema.soundLayer( '{clip}' ) ] ),
    Schema.phase( 'beep' , Schema.duration( 'fixed' , 1 ) , [ Object.assign( Schema.soundLayer() , { source: 'tone' , volume: 0.5 } ) ] ),
  ];
  snd.trial_types.push( st );
  var sr = Schema.run( 'R' , st.id );
  sr.instructions.layers = [ Schema.soundLayer( 'a'.repeat( 64 ) ) ];
  sr.blocks[ 0 ].mix[ 0 ].count = 3;
  snd.runs.push( sr );
  snd.fixation.layers.push( Schema.soundLayer( 'a'.repeat( 64 ) ) );
  snd = Schema.normalise( JSON.parse( JSON.stringify( snd ) ) );
` );
const heard = run( "Compile.runPlans( snd , X , snd.runs[ 0 ].id , { seed: 1 } )[ 0 ]" );
const hears = heard.segments.filter( ( s ) => s.phase === "hear" );
check( "a design with sound survives normalising unchanged" , run( "JSON.stringify( Schema.normalise( JSON.parse( JSON.stringify( snd ) ) ) ) === JSON.stringify( snd )" ) );
check( "a plan with sound is format 2" , heard.format === "fmri-run-plan/2" );
check( "a plan without is still format 1" , fullRun.format === "fmri-run-plan/1" && fullRun.segments.every( ( s ) => !( "sounds" in s ) ) );
check( "each trial plays its own item's clip" , JSON.stringify( hears.map( ( s ) => ( s.sounds ? s.sounds[ 0 ].label : null ) ) ) === '["clip a","clip b",null]' );
check( "sounds are never layers" , heard.segments.every( ( s ) => s.layers.every( ( l ) => l.kind !== "sound" ) ) );
check( "a tone needs no file" , JSON.stringify( heard.segments.find( ( s ) => s.phase === "beep" ).sounds ) === '[{"kind":"tone","frequency":440,"seconds":0.2,"volume":0.5,"label":"440 Hz"}]' );
check( "the plan lists the clips it plays" , Object.keys( heard.media ).sort().join() === "a".repeat( 64 ) + "," + "b".repeat( 64 ) && heard.media[ "b".repeat( 64 ) ].seconds === 3 );
check( "instructions with only a sound still show" , heard.segments[ 0 ].kind === "instructions" && heard.segments[ 0 ].sounds.length === 1 );
check( "a clip's id is not logged as an item's value" , !( "clip" in hears[ 0 ].item_values ) && hears[ 0 ].item_values.word === "x" );
check( "the fixation mark holds no sound" , run( "snd.fixation.layers.every( ( l ) => l.kind !== 'sound' )" ) );
const complaints = ( key ) => run( "Validate.check( snd ).filter( ( p ) => p.text === 'problems." + key + "' ).length" );
check( "a clip longer than its phase is warned about" , complaints( "sound_too_long" ) === 1 );
run( "snd.trial_types[ 0 ].filters = [ { column: 'word' , values: [ 'x' ] } ];" );
check( "but not one the trial type cannot draw" , complaints( "sound_too_long" ) === 0 );
check( "good sounds are no problem" , complaints( "missing_sound" ) + complaints( "template_not_sound" ) + complaints( "list_missing_sounds" ) + complaints( "missing_picture" ) === 0 );
run( "snd.trial_types[ 0 ].phases[ 0 ].layers[ 1 ].media = '{word}'; snd.lists[ 0 ].items[ 2 ].values.clip = 'c'.repeat( 64 ); snd.runs[ 0 ].instructions.layers[ 0 ].media = 'd'.repeat( 64 );" );
check( "a wrong column, a picture as a sound and a lost sound are" , complaints( "template_not_sound" ) === 1 && complaints( "list_missing_sounds" ) === 1 && complaints( "missing_sound" ) === 1 );
check( "a sound knows where it is used" , run( "Validate.usages( snd , 'media' , 'd'.repeat( 64 ) ).join()" ) === "R" );

// Limits.
const warned = ( key ) => run( "Validate.check( lim ).filter( ( p ) => p.text === 'problems." + key + "' ).length" );
run( "var lim = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );" );
check( "no limit, no warning" , warned( "limit_run" ) === 0 && warned( "limit_session" ) === 0 && warned( "limit_runs" ) === 0 );
run( "lim.limits = { max_run_minutes: 0.5 , max_session_minutes: 1 , max_runs_per_session: 1 };" );
check( "a run over the limit is flagged" , warned( "limit_run" ) > 0 );
check( "a session over the limit is flagged" , warned( "limit_session" ) > 0 );
check( "too many runs are flagged" , warned( "limit_runs" ) > 0 );

// Scanner cards: sizes and timing.
run( `
  var row = ( parameter , value ) => ( { parameter , value , indent: 0 } );
  var epi = { id: 'c' , label: 'EPI' , role: 'functional' , pages: [ { name: 'P' , rows: [
    row( 'Reconstruction matrix' , '96' ) , row( 'slices' , '58' ) , row( 'Act. TR/TE (ms)' , '2000 / 36' ) ,
    row( 'Total scan duration' , '23:59.9' ) , row( 'dyn scans' , '712' ) , row( 'dummy scans' , '6' ) ] } ] };
  var sized = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  sized.runs.forEach( ( r ) => { r.card = Scanners.ref( epi ); } );
` );
check( "a volume is the matrix squared by the slices at 16 bits" , run( "Scanners.ref( epi ).volume_bytes" ) === 96 * 96 * 58 * 2 );
check( "a structural card has no volume size" , run( "Scanners.ref( Object.assign( {} , epi , { role: 'structural' } ) ).volume_bytes" ) === 0 );
check( "a run's data leaves out the dummies" , run( "var i = Timing.run( sized , sized.runs[ 0 ] ); Timing.runBytes( sized , sized.runs[ 0 ] ) === ( i.volumes.max - i.dummy ) * 96 * 96 * 58 * 2" ) );
check( "a run with no card is counted, not guessed" , run( "var u = JSON.parse( JSON.stringify( sized ) ); u.runs.forEach( ( r ) => { r.card = null; } ); var d = Timing.dataVolume( u ); d.total === 0 && d.unsized > 0" ) );
check( "the total is sessions by count by participants" , run( "var v = Timing.dataVolume( sized ); v.total === v.perParticipant * sized.budget.participants" ) );
check( "sizes read in MB and GB" , run( "Timing.size( 5 * 1024 * 1024 ) + ' ' + Timing.size( 3 * 1024 ** 3 )" ) === "5 MB 3.00 GB" );
check( "the console clock" , run( "[ Scanners.clock( 244 ) , Scanners.clock( 1439.9 ) , Scanners.clock( 59.96 ) ].join()" ) === "04:04.0,23:59.9,01:00.0" );
check( "only what differs is offered for writing back" , run( "Scanners.timingChanges( sized , sized.runs[ 0 ] , epi ).length" ) === 3 );
check( "a parameter the card lacks is marked" , run( "var bare = { pages: [ { name: 'P' , rows: [] } ] }; Scanners.timingChanges( sized , sized.runs[ 0 ] , bare ).every( ( c ) => c.missing )" ) );

// Jittered leads.
run( `
  var jd = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var jr = jd.runs.find( ( r ) => r.blocks.length > 1 );
  var plainLead = Compile.runPlans( jd , X , jr.id , { seed: 7 } )[ 0 ].segments.find( ( s ) => s.kind === 'lead_in' ).duration;
  jr.lead_in.jitter = Object.assign( Schema.duration( 'uniform' , 5 , 9 ) );
  var leadsOf = ( seed ) => Compile.runPlans( jd , X , jr.id , { seed: seed } )[ 0 ].segments.find( ( s ) => s.kind === 'lead_in' ).duration;
` );
check( "a fixed lead is its seconds" , run( "plainLead === jr.lead_in.seconds" ) );
check( "a jittered lead is drawn in range" , run( "[ 1 , 2 , 3 , 4 , 5 , 6 ].every( ( s ) => leadsOf( s ) >= 5 && leadsOf( s ) <= 9 )" ) );
check( "a jittered lead varies" , run( "new Set( [ 1 , 2 , 3 , 4 , 5 , 6 ].map( leadsOf ) ).size" ) > 1 );
check( "a seed gives the same lead" , run( "leadsOf( 3 ) === leadsOf( 3 )" ) );
check( "a run's length range includes its lead's" , run( "Timing.run( jd , jr ).functional.max - Timing.run( jd , jr ).functional.min" ) >= 4 );
check( "jitter survives normalising" , run( "Schema.normalise( jd ).runs.find( ( r ) => r.id === jr.id ).lead_in.jitter.kind" ) === "uniform" );
check( "a run with no jitter keeps none" , run( "Schema.normalise( { name: 'x' , runs: [ { lead_in: { seconds: 3 } } ] } ).runs[ 0 ].lead_in.jitter" ) === null );

// Importing an old design.
const v2 = fs.readFileSync( path.join( __dirname , "old_design_v2.json" ) , "utf8" );
run( "var old = " + v2 + "; var imported = Legacy.convertDesign( old , [] ); var idoc = imported.doc;" );
const question = "old.trials.filter( ( t ) => t.phases.some( ( p ) => p.shows === 'question' && !/audio/i.test( p.name ) ) )";
const others = run( "old.roles.length - 1" );
check( "every condition becomes a trial type" , run( "idoc.trial_types.length" ) === run( "old.trials.length" ) + others * run( question + ".length" ) );
check( "a condition keeps its own cue" , run( "idoc.trial_types.find( ( t ) => t.name.endsWith( '· passive_read' ) && t.phases.some( ( p ) => p.layers.some( ( l ) => l.text === '○' ) ) ) != null" ) );
check( "a condition that hides the question hides it" , run( "idoc.trial_types.filter( ( t ) => t.name.endsWith( '· cue_only' ) ).every( ( t ) => !t.phases.some( ( p ) => p.layers.some( ( l ) => l.text === '{text}' ) ) )" ) );
check( "a condition keeps its response" , run( "idoc.trial_types.find( ( t ) => t.name.endsWith( '· constant_word' ) ).notes" ).includes( "ready" ) );
check( "with no share of trials, runs play only the trial" , run( "idoc.runs.every( ( r ) => r.blocks.every( ( b ) => b.mix.length === 1 ) )" ) );
check( "the old limits become warnings" , run( "idoc.limits.max_run_minutes" ) === 20 && run( "idoc.limits.max_runs_per_session" ) === 8 );
run( "var withShare = JSON.parse( JSON.stringify( old ) ); var asked = withShare.trials.find( ( t ) => /Question Trial/.test( t.name ) ); asked.controlPct = 20; var theRun = withShare.runs.find( ( r ) => r.trial === asked.id ); theRun.trialsPerBlock = 30; theRun.blocksPerRun = 1; var sdoc = Legacy.convertDesign( withShare , [] ).doc; var mix = sdoc.runs.find( ( r ) => r.name === theRun.name ).blocks[ 0 ].mix;" );
check( "a control share reaches the run" , run( "mix.length" ) > 1 );
check( "a control share keeps the block's size" , run( "mix.reduce( ( n , m ) => n + m.count , 0 )" ) === 30 );
check( "a control share is the share asked for" , run( "mix[ 0 ].count" ) === 24 );
run( "var off = JSON.parse( JSON.stringify( old ) ); var offBlock = off.sessions[ 0 ].blocks[ 0 ]; offBlock.enabled = false; var odoc = Legacy.convertDesign( off , [] ).doc;" );
check( "a block switched off stays, switched off" , run( "odoc.sessions[ 0 ].steps.some( ( s ) => s.enabled === false )" ) );

// Session breaks reach the screen between runs.
run( `var bdoc = Schema.normalise( JSON.parse( JSON.stringify( idoc ) ) );
  var brun = bdoc.runs[ 0 ];
  var bses = bdoc.sessions[ 0 ];
  bses.auto_break_minutes = 0;
  bses.steps = [
    { id: 'a' , kind: 'run' , run: brun.id , enabled: true } ,
    { id: 'b' , kind: 'break' , minutes: 2 , enabled: true } ,
    { id: 'c' , kind: 'break' , minutes: 1 , enabled: false } ,
    { id: 'd' , kind: 'scan' , minutes: 5 , enabled: true } ,
    { id: 'e' , kind: 'run' , run: brun.id , enabled: true } ,
    { id: 'f' , kind: 'run' , run: brun.id , enabled: true } ,
    { id: 'g' , kind: 'break' , minutes: 3 , enabled: true } ,
  ];
  var bplans = Compile.sessionPlans( bdoc , { id: 'x' , name: 'x' } , bses.id , { seed: 1 , participant: 'p' , scanner: 'wait' } );` );
check( "a break step goes on the run before it" , run( "bplans[ 0 ].break_after" ) === 120 );
check( "a run with no break after it has none" , run( "bplans[ 1 ].break_after" ) === undefined );
check( "a break after the last run is dropped" , run( "bplans[ 2 ].break_after" ) === undefined );
run( "bses.auto_break_minutes = 1.5; bses.steps = bses.steps.filter( ( s ) => s.kind === 'run' ); var aplans = Compile.sessionPlans( bdoc , { id: 'x' , name: 'x' } , bses.id , { seed: 1 , participant: 'p' , scanner: 'wait' } );" );
check( "an automatic break does too" , run( "aplans[ 0 ].break_after" ) === 90 && run( "aplans[ 1 ].break_after" ) === 90 );

// Which saved version a plan came from.
check( "a plan says which revision it came from" , run( "Compile.sessionPlans( bdoc , { id: 'x' , name: 'x' } , bses.id , { seed: 1 , scanner: 'wait' , revision: 7 } )[ 0 ].revision" ) === 7 );
check( "a plan with no saved revision has none" , run( "'revision' in aplans[ 0 ]" ) === false );

// A response on the trigger key.
run( "var vdoc = Schema.normalise( JSON.parse( JSON.stringify( idoc ) ) ); vdoc.scanner.trigger_key = '5'; vdoc.trial_types[ 0 ].phases[ 0 ].response.keys = [ 'num_5' ];" );
check( "a response on the trigger key is an error" , run( "Validate.check( vdoc ).some( ( p ) => p.level === 'error' && p.text === 'problems.response_is_trigger' )" ) );

// Design-wide jitter.
run( `
  var jdoc = Schema.normalise( JSON.parse( JSON.stringify( idoc ) ) );
  jdoc.trial_types[ 0 ].phases = [
    Schema.phase( "A" , Schema.jittered( 2 , 10 ) , Schema.fixation() ),
    Schema.phase( "B" , Object.assign( Schema.duration( "uniform" , 3 , 5 ) ) , Schema.fixation() ),
  ];
  jdoc.scanner.tr = 2;
  jdoc.jitter = { mode: "geometric" , p: 0.25 , scale: 0.5 , cap_trs: 0 };
  jdoc = Schema.normalise( jdoc );
  var inherited = jdoc.trial_types[ 0 ].phases[ 0 ].duration;
  var own = jdoc.trial_types[ 0 ].phases[ 1 ].duration;
` );
check( "a phase takes the design's jitter" , run( "inherited.kind === 'geometric' && inherited.p === 0.25" ) );
check( "a phase with its own jitter keeps it" , run( "own.kind === 'uniform' && own.inherit === false" ) );
run( "jdoc.jitter.mode = 'exponential'; jdoc.jitter.scale = 0.7; jdoc = Schema.normalise( jdoc ); inherited = jdoc.trial_types[ 0 ].phases[ 0 ].duration; own = jdoc.trial_types[ 0 ].phases[ 1 ].duration;" );
check( "changing the design changes those who follow it" , run( "inherited.kind === 'exponential' && inherited.scale === 0.7" ) );
check( "and nobody else" , run( "own.kind === 'uniform'" ) );
check( "a phase keeps its own window" , run( "inherited.min === 2 && inherited.max === 10" ) );
run( "jdoc.jitter = { mode: 'geometric' , p: 0.5 , scale: 0.5 , cap_trs: 2 }; jdoc = Schema.normalise( jdoc ); inherited = jdoc.trial_types[ 0 ].phases[ 0 ].duration;" );
check( "the cap limits a wait to that many TRs" , run( "Timing.span( inherited , 2 ).max" ) === 6 );
check( "sampling obeys the cap" , run( "var capRng = Compile.rng( 3 ); Array.from( { length: 500 } , () => Timing.sample( inherited , 2 , capRng ) ).every( ( x ) => x <= 6 )" ) );
check( "a design with no cap uses the whole window" , run( "Timing.span( Object.assign( {} , inherited , { cap_trs: 0 } ) , 2 ).max" ) === 10 );
run( "var flatTt = { phases: [ { duration: Schema.normalise( { jitter: { mode: 'geometric' , p: 0.5 } , trial_types: [ { phases: [ { duration: { kind: 'uniform' , min: 2 , max: 10 , inherit: true } } ] } ] } ).trial_types[ 0 ].phases[ 0 ].duration } ] }; var flatDoc = { scanner: { tr: 2 } };" );
check( "a geometric wait saves time against a flat one" , run( "Timing.flatDelta( flatDoc , flatTt )" ) < -1 );
check( "a fixed trial is the same as flat" , run( "Timing.flatDelta( flatDoc , { phases: [ { duration: Schema.duration( 'fixed' , 3 ) } ] } )" ) === 0 );
check( "a lead-in can follow the design" , run( `
  var ldoc = Schema.normalise( JSON.parse( JSON.stringify( jdoc ) ) );
  ldoc.runs[ 0 ].lead_in.jitter = Schema.jittered( 4 , 10 );
  ldoc.jitter.mode = "uniform";
  Schema.normalise( ldoc ).runs[ 0 ].lead_in.jitter.kind === "uniform"
` ) );

// Format 3 keeps an old design's timing exactly.
run( `
  var oldJitter = {
    name: "x" , format_version: 2 , scanner: { tr: 2 },
    trial_types: [ { id: "t" , phases: [
      { id: "a" , duration: { kind: "geometric" , min: 2 , max: 8 , p: 0.3 } },
      { id: "b" , duration: { kind: "geometric" , min: 2 , max: 8 , p: 0.3 } },
      { id: "c" , duration: { kind: "geometric" , min: 2 , max: 8 , p: 0.7 } },
      { id: "d" , duration: { kind: "exponential" , min: 1 , max: 3 , scale: 0.4 } },
      { id: "e" , duration: { kind: "fixed" , value: 4 } },
    ] } ],
  };
  var migrated = Schema.normalise( oldJitter );
  var by = ( id ) => migrated.trial_types[ 0 ].phases.find( ( p ) => p.id === id ).duration;
` );
check( "a migrated design takes the commonest jitter" , run( "migrated.jitter.mode === 'geometric' && migrated.jitter.p === 0.3" ) );
check( "those who had it follow it" , run( "by( 'a' ).inherit && by( 'b' ).inherit" ) );
check( "those who differed keep their own" , run( "!by( 'c' ).inherit && by( 'c' ).p === 0.7 && !by( 'd' ).inherit && by( 'd' ).kind === 'exponential'" ) );
check( "a migrated design says format 3" , run( "migrated.format_version" ) === 3 );
check( "migration leaves the document it was given alone" , run( "oldJitter.format_version" ) === 2 );
check( "the study file draws the same trials after migrating" , run( `
  var rawStudy = ${ study };
  var plainly = JSON.parse( JSON.stringify( rawStudy ) );
  Schema.durations( plainly ).forEach( ( d ) => { d.inherit = false; } );
  plainly.format_version = 3;
  var a = Schema.normalise( rawStudy ); var b = Schema.normalise( plainly );
  var r = a.runs.find( ( x ) => x.blocks.length > 1 ).id;
  JSON.stringify( Compile.forServer( Compile.runPlans( a , X , r , { seed: 11 } ) ).map( ( p ) => p.segments ) ) === JSON.stringify( Compile.forServer( Compile.runPlans( b , X , r , { seed: 11 } ) ).map( ( p ) => p.segments ) )
` ) );

// The shared fixation mark.
run( `
  var fdoc = Schema.normalise( { name: "f" , trial_types: [ Schema.trialType( "T" ) ] } );
  fdoc.fixation.layers[ 0 ].text = "x";
  fdoc.fixation.layers[ 0 ].height = 0.2;
  fdoc.runs = [ Schema.run( "R" , fdoc.trial_types[ 0 ].id ) ];
  fdoc = Schema.normalise( fdoc );
  var fplan = Compile.runPlans( fdoc , X , fdoc.runs[ 0 ].id , { seed: 1 } )[ 0 ];
  var everyLayer = fplan.segments.flatMap( ( s ) => s.layers );
` );
check( "a plan never holds a fixation layer" , run( "everyLayer.every( ( l ) => l.kind !== 'fixation' )" ) );
check( "a fixation layer draws the design's mark" , run( "fplan.segments.find( ( s ) => s.phase === 'Fixation' ).layers[ 0 ].text" ) === "x" );
check( "lead-ins show the mark too" , run( "fplan.segments.find( ( s ) => s.kind === 'lead_in' ).layers[ 0 ].height" ) === 0.2 );
check( "the mark cannot show itself" , run( "Schema.normalise( { fixation: { layers: [ { kind: 'fixation' } , { kind: 'text' , text: '+' } ] } } ).fixation.layers.length" ) === 1 );
check( "a mark with a column is an error" , run( "fdoc.fixation.layers[ 0 ].text = '{text}'; Validate.check( fdoc ).some( ( p ) => p.text === 'problems.template_no_list' )" ) );
run( "fdoc.fixation.layers[ 0 ].text = 'x';" );

// What's on screen.
run( `
  var sdoc = Schema.normalise( { name: "s" , trial_types: [ Schema.trialType( "T" ) ] } );
  sdoc.trial_types[ 0 ].phases.push( Schema.phase( "Copy" , Schema.duration( "fixed" , 1 ) , [ Schema.textLayer( "+" , 0.1 ) ] ) );
  sdoc.trial_types[ 0 ].phases.push( Schema.phase( "Copy 2" , Schema.duration( "fixed" , 1 ) , [ Schema.textLayer( "+" , 0.1 ) ] ) );
  sdoc = Schema.normalise( sdoc );
  var copies = Inventory.rows( sdoc ).find( ( r ) => r.layer.text === "+" );
` );
check( "copies count as one row" , run( "copies.count" ) === 2 );
check( "a row says where it is" , run( "copies.places.length" ) === 2 );
check( "a template cannot become the mark" , run( "!Inventory.linkable( Schema.textLayer( '{text}' ) )" ) );
run( "Inventory.adopt( sdoc , copies.signature ); sdoc = Schema.normalise( sdoc );" );
check( "adopting a copy makes it the mark" , run( "sdoc.fixation.layers[ 0 ].height" ) === 0.1 );
check( "and links its copies" , run( "!Inventory.rows( sdoc ).some( ( r ) => r.layer.kind === 'text' && r.layer.text === '+' )" ) );
check( "linking changes nothing else" , run( "Inventory.rows( sdoc ).some( ( r ) => r.layer.kind === 'text' && r.layer.text === '{text}' )" ) );
check( "nothing is linked until asked" , run( `
  var plain = Schema.normalise( { format_version: 2 , name: "p" , trial_types: [ { phases: [ { layers: [ { kind: "text" , text: "+" , height: 0.08 } ] } ] } ] } );
  plain.trial_types[ 0 ].phases[ 0 ].layers[ 0 ].kind === "text"
` ) );

// A step repeated.
run( `
  var rdoc = Schema.normalise( JSON.parse( JSON.stringify( bdoc ) ) );
  var rses = rdoc.sessions.find( ( s ) => s.steps.some( ( st ) => st.kind === "run" ) );
  var rstep = rses.steps.find( ( st ) => st.kind === "run" );
  rses.auto_break_minutes = 0;
  var beforeRepeat = Compile.sessionPlans( rdoc , X , rses.id , { seed: 5 } ).length;
  var lengthBefore = Timing.session( rdoc , rses ).seconds.mean;
  var oneRun = Timing.run( rdoc , rdoc.runs.find( ( r ) => r.id === rstep.run ) ).total.mean;
  rstep.repeat = 3;
  var repeated = Compile.sessionPlans( rdoc , X , rses.id , { seed: 5 } );
` );
check( "a run ×3 plays as three runs" , run( "repeated.length" ) === run( "beforeRepeat" ) + 2 );
check( "each has its own label" , run( "new Set( repeated.map( ( p ) => p.run.label ) ).size === repeated.length" ) );
check( "each draws its own trials" , run( `
  var edoc = Schema.example( "E" );
  edoc.sessions[ 0 ].steps = [ Object.assign( Schema.step( "run" , edoc.runs[ 0 ].id ) , { repeat: 2 } ) ];
  var twice = Compile.sessionPlans( edoc , X , edoc.sessions[ 0 ].id , { seed: 5 } );
  twice.length === 2 && JSON.stringify( twice[ 0 ].segments.map( ( s ) => s.duration ) ) !== JSON.stringify( twice[ 1 ].segments.map( ( s ) => s.duration ) )
` ) );
check( "repeats take their time" , Math.abs( run( "Timing.session( rdoc , rses ).seconds.mean - lengthBefore - 2 * oneRun" ) ) < 1e-6 );
check( "a repeat gets the automatic break" , run( "rses.auto_break_minutes = 2; Timing.items( rdoc , rses ).filter( ( i ) => i.auto ).length" ) >= 2 );
check( "a repeat survives saving" , run( "Schema.normalise( JSON.parse( JSON.stringify( rdoc ) ) ).sessions.find( ( s ) => s.id === rses.id ).steps.find( ( st ) => st.id === rstep.id ).repeat" ) === 3 );
check( "a repeat is at least one" , run( "Schema.normalise( { sessions: [ { steps: [ { kind: 'break' , repeat: 0 } ] } ] } ).sessions[ 0 ].steps[ 0 ].repeat" ) === 1 );
check( "a repeat draws on the list like the runs it stands for" , run( `
  var tdoc = Schema.normalise( JSON.parse( JSON.stringify( rdoc ) ) );
  var list = Schema.list( "L" ); list.items = [ Schema.item( { text: "a" } ) , Schema.item( { text: "b" } ) ];
  var tt = Schema.trialType( "T" ); tt.list = list.id; tt.no_repeat = "session";
  var run1 = Schema.run( "R" , tt.id ); run1.blocks[ 0 ].mix[ 0 ].count = 2;
  var one = Object.assign( Schema.step( "run" , run1.id ) , { repeat: 2 } );
  var ses = Schema.session( "S" ); ses.steps = [ one ];
  tdoc.lists = [ list ]; tdoc.trial_types = [ tt ]; tdoc.runs = [ run1 ]; tdoc.sessions = [ ses ];
  Validate.check( Schema.normalise( tdoc ) ).some( ( p ) => p.text === "problems.list_too_short" )
` ) );

// Functional and overhead hours, and the calendar.
run( `
  var hdoc = Schema.normalise( JSON.parse( JSON.stringify( bdoc ) ) );
  var hses = hdoc.sessions.find( ( s ) => s.steps.some( ( st ) => st.kind === "run" ) );
  hdoc.sessions = [ hses ];
  hses.count = 2;
  hses.steps.push( Object.assign( Schema.step( "break" ) , { minutes: 60 } ) );
  hdoc.budget.participants = 3;
  hdoc = Schema.normalise( hdoc );
  var charged = Timing.budget( hdoc );
` );
check( "overhead is what is not a run" , run( "Math.abs( charged.overhead - ( Timing.session( hdoc , hdoc.sessions[ 0 ] ).overhead * 2 * 3 / 3600 ) ) < 1e-9 && charged.overhead >= 6" ) );
check( "by default all of it is charged" , run( "Math.abs( charged.used - charged.functional - charged.overhead ) < 1e-9" ) );
run( "hdoc.budget.count_overhead = false; var free = Timing.budget( hdoc );" );
check( "with the toggle off, only functional time is charged" , run( "Math.abs( free.used - free.functional ) < 1e-9 && free.used < charged.used" ) );
check( "overhead is still reported" , run( "free.overhead === charged.overhead" ) );
check( "a calendar with nothing set says nothing" , run( "hdoc.budget.sessions_per_week = 0; hdoc.budget.weeks_available = 0; Timing.calendar( hdoc ).set === false && Timing.calendar( hdoc ).fits" ) );
run( "hdoc.budget.sessions_per_week = 2; hdoc.budget.weeks_available = 2;" );
check( "weeks needed rounds up" , run( "Timing.calendar( hdoc ).weeksNeeded" ) === 3 );
check( "a study that does not fit warns" , run( "Validate.check( hdoc ).some( ( p ) => p.text === 'problems.over_calendar' && p.level === 'warning' )" ) );
run( "hdoc.budget.weeks_available = 3;" );
check( "a study that fits does not" , run( "!Validate.check( hdoc ).some( ( p ) => p.text === 'problems.over_calendar' )" ) );

// When the run clock starts.
run( "var cdoc = Schema.normalise( JSON.parse( JSON.stringify( bdoc ) ) ); cdoc.scanner.dummy_volumes = 4; cdoc.runs.forEach( ( r ) => { r.dummy_volumes = -1; } ); var crun = cdoc.runs[ 0 ].id; var lastDummy = Compile.runPlans( cdoc , X , crun , { seed: 1 , scanner: 'wait' } )[ 0 ];" );
check( "by default the plan waits for the dummies" , run( "lastDummy.scanner.dummy_volumes === 4 && !( 't0' in lastDummy.scanner )" ) );
run( "cdoc.scanner.t0 = 'first_pulse'; var firstPulse = Compile.runPlans( cdoc , X , crun , { seed: 1 , scanner: 'wait' } )[ 0 ];" );
check( "first pulse means no pulses to wait for" , run( "firstPulse.scanner.dummy_volumes === 0 && firstPulse.scanner.t0 === 'first_pulse'" ) );
check( "and the same run" , run( "firstPulse.total_seconds === lastDummy.total_seconds" ) );
check( "the plan counts the pulses to expect" , run( "firstPulse.volumes" ) === run( "lastDummy.volumes" ) - 4 );
check( "the dialog counts what the Runs screen does" , run( "Compile.acquired( cdoc , firstPulse ) === Compile.acquired( cdoc , lastDummy ) && Compile.acquired( cdoc , lastDummy ) === lastDummy.volumes" ) );
run( "cdoc.scanner.t0 = 'after_dummies'; var afterDummies = Compile.runPlans( cdoc , X , crun , { seed: 1 , scanner: 'wait' } )[ 0 ];" );
check( "the pulse after the dummies waits for one more" , run( "afterDummies.scanner.dummy_volumes === 5 && afterDummies.scanner.t0 === 'after_dummies'" ) );
check( "and that pulse is a real volume, so the scan is no longer" , run( "afterDummies.volumes" ) === run( "lastDummy.volumes" ) );
check( "and the dialog agrees" , run( "Compile.acquired( cdoc , afterDummies ) === lastDummy.volumes" ) );
check( "a setting that does not exist falls back" , run( "Schema.normalise( { scanner: { t0: 'nonsense' } } ).scanner.t0" ) === "last_dummy" );
run( "cdoc.scanner.t0 = 'first_pulse';" );
check( "a run still costs its dummy time" , run( "Timing.run( cdoc , cdoc.runs[ 0 ] ).dummy" ) === 4 );

// The locked order.
check( "a design starts with nothing locked" , run( "Schema.normalise( {} ).schedule.seed" ) === 0 );
check( "a lock survives saving" , run( "Schema.normalise( JSON.parse( JSON.stringify( Schema.normalise( { schedule: { seed: 42 , shuffled_at: 'then' , shuffled_by: 'me' } } ) ) ) ).schedule.seed" ) === 42 );
run( `
  var odoc = Schema.example( "O" );
  var drawn = ( seed ) => Compile.lockedGroups( odoc , X , { seed: seed , scanner: "wait" } );
  var same = ( groups ) => JSON.stringify( groups.map( ( g ) => g.plans.map( ( p ) => p.segments ) ) );
  var groups = drawn( 7 );
  var rows = Compile.schedule( groups[ 0 ].plans );
` );
check( "the same seed draws the same order" , run( "same( drawn( 7 ) ) === same( groups )" ) );
check( "another seed draws another" , run( "same( drawn( 8 ) ) !== same( groups )" ) );
check( "each visit and each run is on the list" , run( "groups.map( ( g ) => g.kind ).join()" ) === "visit,run" );
check( "the list has every trial, counted from 1" , run( "rows.length === groups[ 0 ].plans.reduce( ( n , p ) => n + new Set( p.segments.filter( ( s ) => s.kind === 'phase' ).map( ( s ) => s.trial ) ).size , 0 ) && rows[ 0 ].trial === 1" ) );
check( "a row's phases add up to the plan's" , run( `
  var plan = groups[ 0 ].plans[ 0 ];
  var first = plan.segments.filter( ( s ) => s.trial === 0 );
  rows[ 0 ].onset === first[ 0 ].onset && JSON.stringify( rows[ 0 ].phases.map( ( p ) => p.duration ) ) === JSON.stringify( first.map( ( s ) => s.duration ) )
` ) );
check( "the full list has every segment and a header" , run( `
  var csv = Compile.scheduleCsv( groups ).trim().split( "\\r\\n" );
  csv[ 0 ].startsWith( "played_as,run,kind" ) && csv.length - 1 === groups.reduce( ( n , g ) => n + g.plans.reduce( ( m , p ) => m + p.segments.filter( ( s ) => s.kind !== "instructions" ).length , 0 ) , 0 )
` ) );
check( "a comma in the list stays one cell" , run( "Compile.scheduleCsv( [ { name: 'a,b' , plans: [ { run: { label: 'r' } , segments: [ { kind: 'phase' , trial_type: 'say \"hi\"' , onset: 0 , duration: 1 } ] } ] } ] ).split( '\\r\\n' )[ 1 ]" ) === '"a,b",r,phase,,,"say ""hi""",,,0,1,,,' );
check( "a cell cannot run as a formula" , run( "Compile.scheduleCsv( [ { name: '=1+1' , plans: [ { run: { label: 'r' } , segments: [ { kind: 'phase' , onset: -1 , duration: 1 } ] } ] } ] ).split( '\\r\\n' )[ 1 ]" ) === "'=1+1,r,phase,,,,,,-1,1,,," );

// The study: one seed draws every visit.
run( `
  var sdoc = Schema.example( "S" );
  var slist = Schema.list( "Held" );
  slist.columns = [ Schema.column( "Text" , "text" , [] ) ];
  for ( var i = 0; i < 6; i += 1 ) slist.items.push( Schema.item( { text: "held " + i } ) );
  var big = Schema.list( "Dev" );
  big.columns = [ Schema.column( "Text" , "text" , [] ) ];
  for ( var j = 0; j < 40; j += 1 ) big.items.push( Schema.item( { text: "dev " + j } ) );
  sdoc.lists = [ slist , big ];
  var held = Schema.trialType( "Held" ); held.list = slist.id; held.no_repeat = "study";
  var dev = Schema.trialType( "Dev" ); dev.list = big.id; dev.no_repeat = "session";
  var free = Schema.trialType( "Free" ); free.list = slist.id; free.no_repeat = "none";
  sdoc.trial_types = [ held , dev , free ];
  var srun = Schema.run( "R" ); srun.blocks = [ Object.assign( Schema.block() , { mix: [ { trial_type: held.id , count: 1 } , { trial_type: dev.id , count: 3 } ] } ) ];
  var frun = Schema.run( "F" ); frun.blocks = [ Object.assign( Schema.block() , { mix: [ { trial_type: free.id , count: 1 } ] } ) ];
  sdoc.runs = [ srun , frun ];
  var sses = Schema.session( "C" , srun.id ); sses.count = 90; sses.steps = [ Schema.step( "run" , srun.id ) ];
  sdoc.sessions = [ sses ];
  sdoc.calendar.participants = [ Schema.participant( "P01" ) , Schema.participant( "P02" ) ];
  sdoc = Schema.normalise( sdoc );
  var drawStudy = ( d , seed , who ) => Compile.study( d , X , { seed: seed , participant: who || "" } );
  var itemsByVisit = ( visits , name ) => visits.map( ( v ) => v.plans.flatMap( ( p ) => p.segments.filter( ( s ) => s.trial_type === name && s.item ) ).map( ( s ) => s.item ) ).map( ( ids ) => Array.from( new Set( ids ) ) );
  var whole = drawStudy( sdoc , 7 , "P01" );
  var heldIds = itemsByVisit( whole , "Held" ).map( ( ids ) => ids[ 0 ] );
  var counts = {}; heldIds.forEach( ( id ) => { counts[ id ] = ( counts[ id ] || 0 ) + 1; } );
  var json = ( visits ) => JSON.stringify( visits.map( ( v ) => v.plans.map( ( p ) => p.segments ) ) );
` );
check( "a study has every visit" , run( "whole.length" ) === 90 );
check( "the same seed and participant draw the same study" , run( "json( drawStudy( sdoc , 7 , 'P01' ) ) === json( whole )" ) );
check( "another participant draws another study" , run( "json( drawStudy( sdoc , 7 , 'P02' ) ) !== json( whole )" ) );
check( "without per-participant orders, participants draw alike" , run( "var same = JSON.parse( JSON.stringify( sdoc ) ); same.schedule.per_participant = false; same = Schema.normalise( same ); json( drawStudy( same , 7 , 'P01' ) ) === json( drawStudy( same , 7 , 'P02' ) )" ) );
check( "per-participant orders are on unless switched off" , run( "Schema.normalise( {} ).schedule.per_participant === true && Schema.normalise( { schedule: { per_participant: false } } ).schedule.per_participant === false" ) );
check( "two visits of one session differ" , run( "JSON.stringify( whole[ 0 ].plans[ 0 ].segments.map( ( s ) => [ s.item , s.duration ] ) ) !== JSON.stringify( whole[ 1 ].plans[ 0 ].segments.map( ( s ) => [ s.item , s.duration ] ) )" ) );
check( "whole study shows every item equally often" , run( "Object.keys( counts ).length === 6 && Object.values( counts ).every( ( n ) => n === 15 )" ) );
check( "whole study shows each item once per cycle" , run( "var ok = true; for ( var c = 0; c < 15; c += 1 ) ok = ok && new Set( heldIds.slice( c * 6 , c * 6 + 6 ) ).size === 6; ok" ) );
check( "whole study does not repeat across a cycle's edge" , run( "heldIds.every( ( id , n ) => n === 0 || id !== heldIds[ n - 1 ] )" ) );
check( "whole study cycling is not a warning" , run( "whole.every( ( v ) => !v.plans[ 0 ].warnings.some( ( w ) => w.kind === 'reused' ) )" ) );
check( "not within a session spreads items over visits" , run( "var devSeen = itemsByVisit( whole.slice( 0 , 13 ) , 'Dev' ).flat(); new Set( devSeen ).size === Math.min( 40 , devSeen.length )" ) );
check( "one visit alone is that visit of the study" , run( "JSON.stringify( Compile.sessionPlans( sdoc , X , sses.id , { seed: 7 , participant: 'P01' , visit: 17 } ).map( ( p ) => p.segments ) ) === JSON.stringify( whole[ 16 ].plans.map( ( p ) => p.segments ) )" ) );
check( "a jitter edit leaves the items alone" , run( `
  var jit = JSON.parse( JSON.stringify( sdoc ) ); jit.trial_types.forEach( ( tt ) => { tt.phases[ 0 ].duration = Schema.duration( "fixed" , 3 ); } ); jit = Schema.normalise( jit );
  JSON.stringify( itemsByVisit( drawStudy( jit , 7 , 'P01' ) , 'Held' ) ) === JSON.stringify( itemsByVisit( whole , 'Held' ) )
` ) );
check( "other trial types drawing the same items do not cut a cycle short" , run( `
  var share = Schema.normalise( JSON.parse( JSON.stringify( sdoc ) ) );
  var heldS = share.trial_types.find( ( t ) => t.name === "Held" );
  heldS.balance_by = "kind";
  share.lists[ 0 ].columns.push( Schema.column( "Kind" , "text" , [] ) );
  share.lists[ 0 ].items.forEach( ( item , n ) => { item.values.kind = n < 2 ? "" : ( n % 2 ? "a" : "b" ); } );
  var other = Schema.trialType( "Other" ); other.list = share.lists[ 0 ].id; other.no_repeat = "session";
  share.trial_types.push( other );
  var orun2 = Schema.run( "O" ); orun2.blocks = [ Object.assign( Schema.block() , { mix: [ { trial_type: other.id , count: 2 } ] } ) ];
  share.runs.push( orun2 );
  share.sessions[ 0 ].steps.push( Schema.step( "run" , orun2.id ) );
  share = Schema.normalise( share );
  var heldPicks = itemsByVisit( drawStudy( share , 9 , 'P01' ) , 'Held' ).map( ( ids ) => ids[ 0 ] );
  var t2 = {}; heldPicks.forEach( ( id ) => { t2[ id ] = ( t2[ id ] || 0 ) + 1; } );
  Object.keys( t2 ).length === 6 && Object.values( t2 ).every( ( n ) => n === 15 )
` ) );
check( "allowed draws each visit on its own" , run( `
  var fdoc2 = JSON.parse( JSON.stringify( sdoc ) ); fdoc2.sessions[ 0 ].steps = [ Schema.step( "run" , frun.id ) ]; fdoc2 = Schema.normalise( fdoc2 );
  var picks = itemsByVisit( drawStudy( fdoc2 , 3 , 'P01' ) , 'Free' ).map( ( ids ) => ids[ 0 ] );
  var tally = {}; picks.forEach( ( id ) => { tally[ id ] = ( tally[ id ] || 0 ) + 1; } );
  new Set( picks ).size > 1 && Object.values( tally ).some( ( n ) => n !== 15 )
` ) );

check( "the Order screen's list is the visit sequence" , run( `
  var odoc3 = Schema.normalise( JSON.parse( JSON.stringify( sdoc ) ) );
  var other3 = Schema.session( "Other" , odoc3.runs[ 1 ].id ); other3.steps = [ Schema.step( "run" , odoc3.runs[ 1 ].id ) ];
  odoc3.sessions.push( other3 );
  odoc3.order = [ odoc3.sessions[ 0 ].id , other3.id , odoc3.sessions[ 0 ].id ];
  odoc3 = Schema.normalise( odoc3 );
  var seq3 = Compile.visitSequence( odoc3 , "" ).map( ( s ) => s.name ).join();
  var drawn3 = Compile.study( odoc3 , X , { seed: 2 } ).map( ( v ) => v.visit + ":" + v.session.name ).join();
  seq3 === "C,Other,C" && drawn3 === "1:C,2:Other,3:C"
` ) );

// Block and run order.
run( `
  var odoc2 = Schema.normalise( JSON.parse( JSON.stringify( sdoc ) ) );
  var orun = odoc2.runs[ 0 ];
  var mk = ( name , pinned ) => Object.assign( Schema.block() , { name: name , pinned: pinned , mix: [ { trial_type: odoc2.trial_types[ 1 ].id , count: 1 } ] } );
  orun.blocks = [ mk( "Rest" , true ) , mk( "A" , false ) , mk( "B" , false ) , mk( "C" , false ) ];
  var blockNames = ( r , seed , occ ) => Compile.trialSequence( r , Compile.rng( seed ) , occ ).map( ( u ) => u.block.name ).join();
` );
check( "blocks play as listed by default" , run( "blockNames( orun , 1 , 0 )" ) === "Rest,A,B,C" );
check( "shuffled blocks keep a pinned block in place" , run( "orun.block_order = 'shuffle'; var orders = new Set(); for ( var q = 1; q < 40; q += 1 ) orders.add( blockNames( orun , q , 0 ) ); orders.size > 1 && Array.from( orders ).every( ( o ) => o.startsWith( 'Rest,' ) )" ) );
check( "rotated blocks cycle through every start" , run( "orun.block_order = 'rotate'; [ 0 , 1 , 2 , 3 ].map( ( k ) => blockNames( orun , 1 , k ) ).join( '|' )" ) === "Rest,A,B,C|Rest,B,C,A|Rest,C,A,B|Rest,A,B,C" );
check( "a block order survives saving" , run( "Schema.normalise( JSON.parse( JSON.stringify( odoc2 ) ) ).runs[ 0 ].block_order === 'rotate' && Schema.normalise( JSON.parse( JSON.stringify( odoc2 ) ) ).runs[ 0 ].blocks[ 0 ].pinned === true" ) );
run( `
  var rses2 = Schema.session( "Two" );
  var r2 = Schema.normalise( JSON.parse( JSON.stringify( sdoc ) ) );
  var runA = r2.runs[ 0 ] , runB = Object.assign( JSON.parse( JSON.stringify( r2.runs[ 0 ] ) ) , { id: "run_b" , name: "B" } );
  var runC = Object.assign( JSON.parse( JSON.stringify( r2.runs[ 0 ] ) ) , { id: "run_c" , name: "C" } );
  r2.runs.push( runB , runC );
  rses2.steps = [ Schema.step( "scan" ) , Schema.step( "run" , runA.id ) , Schema.step( "run" , runB.id ) , Object.assign( Schema.step( "run" , runC.id ) , { pinned: true } ) ];
  var stepNames = ( mode , seed , occ ) => { rses2.run_order = mode; return Compile.visitSteps( r2 , rses2 , Compile.rng( seed ) , occ ).map( ( st ) => st.kind === "run" ? r2.runs.find( ( r ) => r.id === st.run ).name : st.kind ).join(); };
` );
check( "runs play as listed by default" , run( "stepNames( 'listed' , 1 , 0 )" ) === "scan,R,B,C" );
check( "rotated runs alternate across visits, scans and pinned runs stay" , run( "stepNames( 'rotate' , 1 , 0 ) + '|' + stepNames( 'rotate' , 1 , 1 )" ) === "scan,R,B,C|scan,B,R,C" );
check( "shuffled runs keep scans and pinned runs in place" , run( "var seenOrders = new Set(); for ( var q = 1; q < 30; q += 1 ) seenOrders.add( stepNames( 'shuffle' , q , 0 ) ); seenOrders.size === 2 && Array.from( seenOrders ).every( ( o ) => o.startsWith( 'scan,' ) && o.endsWith( ',C' ) )" ) );
check( "a session's run order reaches its plans" , run( `
  r2.sessions = [ Object.assign( rses2 , { count: 2 , run_order: "rotate" } ) ]; var r2n = Schema.normalise( r2 );
  var two = Compile.study( r2n , X , { seed: 1 } );
  two[ 0 ].plans.map( ( p ) => p.run.name ).join() === "R,B,C" && two[ 1 ].plans.map( ( p ) => p.run.name ).join() === "B,R,C"
` ) );

// What a card keeps.
run( `
  var card = { id: "c" , label: "EPI" , role: "functional" , pages: [ { name: "P" , rows: [
    { parameter: "Act. TR/TE (ms)" , value: "2000 / 36" }, { parameter: "ACQ voxel MPS (mm)" , value: "2.48 / 2.51 / 2.50" },
    { parameter: "slices" , value: "58" }, { parameter: "MB Factor" , value: "2" }, { parameter: "Flip angle (deg)" , value: "90" },
    { parameter: "technique" , value: "FFE" }, { parameter: "Fast Imaging mode" , value: "EPI" },
  ] } ] };
  var ref = Scanners.ref( card );
  var kept = Schema.normalise( { runs: [ { card: ref } ] } ).runs[ 0 ].card;
  var acquired = Scanners.acquisition( kept );
` );
check( "a snapshot keeps the acquisition" , run( "kept.te_ms === 36 && kept.flip === '90' && kept.mb === '2'" ) );
check( "the sequence reads as the console says" , run( "acquired.sequence" ) === "EPI (FFE)" );
check( "voxels read as a size" , run( "acquired.voxel" ) === "2.48 × 2.51 × 2.50" );
check( "TR comes back in ms" , run( "acquired.tr_ms" ) === 2000 );
check( "an old snapshot is not stale for what it never kept" , run( `
  Scanners.cards = [ card ]; Scanners.loaded = true;
  var older = Object.assign( {} , ref , { te_ms: 0 , voxel: "" , slices: "" , mb: "" , flip: "" , sequence: "" } );
  !Scanners.stale( older ) && Scanners.acquisition( older ).te_ms === 36
` ) );
check( "a changed TE is stale" , run( "Scanners.stale( Object.assign( {} , ref , { te_ms: 30 } ) )" ) );

// Importing the old planner's fields.
run( `
  var oldFile = {
    meta: { studyTitle: "Old" , investigator: "A. Person" , institution: "Uni" , designId: "-" , notes: "n" },
    budget: { totalScannerHours: 50 , sessionsPerWeek: 3 , weeksAvailable: 30 , countOverheadAgainstBudget: false },
    jitter: { mode: "geometric" , p: 0.4 , truncation: "trs" , nMaxCap: 2 },
    presentation: { fixation: { text: "o" , height: 0.1 } },
    trials: [ { id: "t" , name: "T" , phases: [ { name: "Wait" , shows: "fixation" , min: 2 , max: 10 , jitter: true } ] } ],
    runs: [] , sessions: [ { id: "s" , name: "S" , blocks: [ { kind: "break" , label: "b" , minutes: 5 , count: 3 } ] } ],
  };
  var imported = Legacy.convertDesign( oldFile , [] ).doc;
` );
check( "the old identity comes across" , run( "imported.meta.investigator === 'A. Person' && imported.meta.institution === 'Uni' && imported.meta.design_id === ''" ) );
check( "and stays out of the notes" , run( "imported.notes" ) === "n" );
check( "the old calendar comes across" , run( "imported.budget.sessions_per_week === 3 && imported.budget.weeks_available === 30" ) );
check( "the old overhead toggle comes across" , run( "imported.budget.count_overhead" ) === false );
check( "the old jitter is the design's" , run( "imported.jitter.mode === 'geometric' && imported.jitter.p === 0.4 && imported.jitter.cap_trs === 2" ) );
check( "old phases follow it" , run( "imported.trial_types[ 0 ].phases[ 0 ].duration.inherit" ) === true );
check( "the old fixation is the design's mark" , run( "imported.fixation.layers[ 0 ].text === 'o' && imported.trial_types[ 0 ].phases[ 0 ].layers[ 0 ].kind === 'fixation'" ) );
check( "an old count becomes a repeat" , run( "imported.sessions[ 0 ].steps.length === 1 && imported.sessions[ 0 ].steps[ 0 ].repeat === 3" ) );

// Expected keys: from a column through a value -> key table, or fixed.
run( `
  var scored = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var press = scored.trial_types.find( ( tt ) => tt.phases.some( ( p ) => p.response.keys.length ) );
  var pressPhase = press.phases.find( ( p ) => p.response.keys.length );
  var pressList = scored.lists.find( ( l ) => l.id === press.list );
  pressPhase.response.correct = { column: "answer" , key: "" , map: { yes: "1" , no: "2" } };
  var yesItem = pressList.items.find( ( i ) => i.values.answer === "yes" );
  var noItem = pressList.items.find( ( i ) => i.values.answer === "no" );
` );
check( "a column's value picks the expected key" , run( "Compile.response( pressPhase , yesItem ).correct === '1' && Compile.response( pressPhase , noItem ).correct === '2'" ) );
check( "a value with no key is not scored" , run( "Compile.response( pressPhase , { values: { answer: 'maybe' } } ).correct === undefined" ) );
check( "a fixed key is expected of every item" , run( "pressPhase.response.correct = { column: '' , key: '2' , map: {} }; Compile.response( pressPhase , yesItem ).correct === '2'" ) );
check( "a key the phase does not record is never expected" , run( "pressPhase.response.correct = { column: '' , key: 'q' , map: {} }; Compile.response( pressPhase , yesItem ).correct === undefined" ) );
check( "an unscored phase stays as it was" , run( "JSON.stringify( Compile.response( doc.trial_types.find( ( tt ) => tt.id === press.id ).phases.find( ( p ) => p.response.keys.length ) , yesItem ) ) === JSON.stringify( { keys: [ '1' , '2' ] , ends_phase: true } )" ) );
check( "normalise keeps a column's table and drops bad keys" , run( "JSON.stringify( Schema.normalise( { trial_types: [ { phases: [ { response: { keys: [ '1' ] , correct: { column: 'answer' , map: { yes: '1' , no: 'bad key' } } } } ] } ] } ).trial_types[ 0 ].phases[ 0 ].response.correct ) === JSON.stringify( { column: 'answer' , key: '' , map: { yes: '1' } } )" ) );

// Time shared between a trial's responses (the Predicted response card).
run( "var ovDoc = { hrf: doc.hrf , scanner: doc.scanner }; var ovPhase = ( id , s , m ) => ( { id: id , name: id , modelled: m , duration: Schema.duration( 'fixed' , s ) } );" +
  "var ovType = ( tail ) => ( { id: 'tt' , name: 'tt' , phases: [ ovPhase( 'prompt' , 2 , true ) , ovPhase( 'gap' , 2 , false ) , ovPhase( 'answer' , 2 , true ) , ovPhase( 'iti' , tail , false ) ] } );" );
const tight = run( "Efficiency.trial( ovDoc , ovType( 1 ) , 2 )" );
const loose = run( "Efficiency.trial( ovDoc , ovType( 30 ) , 2 )" );
const fractions = tight.traces.flatMap( ( x ) => [ x.fromEarlier.fraction , x.intoNext.fraction ].concat( x.shared ) );
check( "overlap fractions are shares" , fractions.every( ( f ) => f >= 0 && f <= 1 ) );
check( "a longer gap after the trial shares less with the next" , loose.traces[ 1 ].intoNext.fraction < tight.traces[ 1 ].intoNext.fraction );
check( "the answer shares more with earlier than the prompt, once trials are apart" , loose.traces[ 1 ].fromEarlier.fraction > loose.traces[ 0 ].fromEarlier.fraction );
check( "the answer's window is shared with the prompt" , loose.traces[ 1 ].shared[ 0 ] > 0.3 );
run( "var ovShort = Efficiency.trial( ovDoc , { id: 's' , name: 's' , phases: [ ovPhase( 'flash' , 1 , true ) , ovPhase( 'iti' , 1 , false ) ] } , 2 );" );
check( "a short trial counts every later trial its response reaches" , run( "Efficiency.neighbours( ovShort.traces , ovShort.period , ovDoc.hrf ).some( ( e ) => e.r >= 3 )" ) );
check( "a short trial shares most of its response with later trials" , run( "ovShort.traces[ 0 ].intoNext.fraction > 0.5" ) );
const curves = run( "var ovView = Math.max( ...ovShort.traces.map( ( x ) => x.window.end ) ); var ovTight = Efficiency.trial( ovDoc , ovType( 1 ) , 2 ); Efficiency.trialCurves( ovTight , ovDoc.hrf , 20 , 0.1 )" );
const own = ( j ) => curves.curves.find( ( c ) => c.j === j && c.r === 0 ).values;
check( "shading never stands above its own curve" , curves.fills.every( ( f ) => [ f.earlier , f.next ].every( ( fill ) => fill.every( ( v , k ) => Math.abs( v ) <= Math.abs( own( f.j )[ k ] ) + 1e-9 ) ) ) );
check( "nothing is shaded before a response starts" , curves.fills.every( ( f ) => f.earlier.every( ( v , k ) => curves.t[ k ] > tight.traces[ f.j ].onset || v === 0 ) ) );
check( "the answer's curve is shaded where the prompt overlaps it" , curves.fills[ 1 ].earlier.some( ( v ) => v !== 0 ) );
const fine = run( "Efficiency.trialCurves( ovTight , ovDoc.hrf , 40 , 0.05 )" );
const fineTraces = run( "ovTight.traces" );
const shadedSeconds = ( fill ) => fill.filter( ( v ) => v !== 0 ).length * 0.05;
check( "the numbers count only the time the shading shows" , fine.fills.every( ( f ) => Math.abs( shadedSeconds( f.earlier ) - fineTraces[ f.j ].fromEarlier.seconds ) <= 0.2 && Math.abs( shadedSeconds( f.next ) - fineTraces[ f.j ].intoNext.seconds ) <= 0.2 ) );
const cardFills = run( "Efficiency.responseFills( ovTight , ovDoc.hrf )" );
const cardTraces = run( "ovTight.traces.map( ( x ) => x.values )" );
// The chart draws trial 1's fills (r = 0), under curves that start from rest.
const cardFirst = cardFills.filter( ( f ) => f.r === 0 );
check( "the response chart's shading stays under its curves" , cardFills.length === cardTraces.length * run( "ovTight.repeats" ) && cardFirst.every( ( f ) => f.earlier.every( ( v , k ) => Math.abs( v ) <= Math.abs( cardTraces[ f.j ][ k ] ) + 1e-6 ) && f.next.every( ( v , k ) => Math.abs( v ) <= Math.abs( cardTraces[ f.j ][ k ] ) + 1e-6 ) ) );
// Trial 1 sits among the trials of a run: its shading counts the trial
// before it, as its numbers do, so the two agree.
check( "the response chart shades what trial 1's numbers count, the trial before included" , cardFirst.every( ( f ) => Math.abs( f.earlier.filter( ( v ) => v !== 0 ).length * 0.1 - fineTraces[ f.j ].fromEarlier.seconds ) <= 0.2 && Math.abs( f.next.filter( ( v ) => v !== 0 ).length * 0.1 - fineTraces[ f.j ].intoNext.seconds ) <= 0.2 ) );
check( "the response chart draws the trials around trial 1, dashed" , run( "Efficiency.neighbourCurves( ovTight , ovDoc.hrf , 1 )" ).some( ( c ) => c.r < 0 ) && run( "Efficiency.neighbourCurves( ovTight , ovDoc.hrf , 1 )" ).some( ( c ) => c.r > 0 ) );
check( "each trace says how long its response is above the level" , fineTraces.every( ( x ) => x.present.seconds > 0 && x.present.seconds <= x.window.seconds && x.present.from > 0 ) );

// The Figure builder's panels (static/js/figurebuilder.js).
run( "var fbType = { id: 'fb' , name: 'fb' , phases: [ ovPhase( 'fix' , 3 , false ) , ovPhase( 'q' , 2 , true ) , ovPhase( 'delay' , 4 , false ) , ovPhase( 'a' , 2 , true ) ] }; var fbResult = Efficiency.trial( ovDoc , fbType , 2 );" );
check( "the lead-in ends where the first modelled phase starts" , run( "Efficiency.leadIn( fbResult ) === 3 && Efficiency.leadIn( ovTight ) === 0" ) );
check( "a trial with nothing modelled has no lead-in" , run( "Efficiency.leadIn( Efficiency.trial( ovDoc , { id: 'n' , name: 'n' , phases: [ ovPhase( 'fix' , 2 , false ) ] } , 2 ) ) === 0" ) );
check( "one trial opens at 0 and reaches past the period" , run( "var w = Efficiency.oneTrialWindow( fbResult , ovDoc.hrf ); w[ 0 ] === 0 && w[ 1 ] >= fbResult.period && w[ 1 ] <= fbResult.t[ fbResult.t.length - 1 ]" ) );
check( "trial 1 alone reaches as far as its last response lasts" , run( "Efficiency.singleTrialEnd( fbResult ) === Math.max( ...fbResult.traces.map( ( x ) => x.window.end ) ) && Efficiency.singleTrialEnd( fbResult ) > fbResult.traces[ 1 ].onset" ) );
check( "a figure starts with every option on" , run( "var fbDoc = Schema.normalise( { trial_types: [ { id: 'a' } , { id: 'b' } ] , figures: [ { name: 'F' } ] } ); var fb = fbDoc.figures[ 0 ]; fb.columns === 2 && fb.one_trial && fb.trim_lead_in && fb.same_scale && fb.notes && fb.color_key && fb.id.length > 0" ) );
check( "a figure keeps existing trial types once, in order" , run( "JSON.stringify( Schema.normalise( { trial_types: [ { id: 'a' } , { id: 'b' } ] , figures: [ { trial_types: [ 'b' , 'gone' , 'a' , 'b' ] , columns: 9 , trim_lead_in: false } ] } ).figures[ 0 ] ) .includes( '\"trial_types\":[\"b\",\"a\"],\"columns\":4,\"one_trial\":true,\"trim_lead_in\":false' )" ) );
check( "a figure can hide its color key" , run( "Schema.normalise( { figures: [ { color_key: false } ] } ).figures[ 0 ].color_key === false" ) );
check( "a document without figures has none" , run( "Schema.normalise( {} ).figures.length === 0" ) );

// Step groups: a group step plays exactly as its steps written in place.
check( "a step group plays the same as its steps written into the session" , run( `( () => {
  var inline = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var grouped = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var group = Schema.stepGroup( 'Setup' );
  grouped.step_groups.push( group );
  var touched = 0;
  grouped.sessions.forEach( ( s ) => {
    if ( s.steps.length < 3 ) return;
    // Everything but the last step goes in the group: runs, scans, breaks.
    if ( !touched ) group.steps = JSON.parse( JSON.stringify( s.steps.slice( 0 , -1 ) ) );
    if ( JSON.stringify( s.steps.slice( 0 , -1 ) ) !== JSON.stringify( group.steps ) ) return;
    s.steps.splice( 0 , s.steps.length - 1 , Object.assign( Schema.step( 'group' ) , { group: group.id } ) );
    touched += 1;
  } );
  grouped = Schema.normalise( grouped );
  if ( !touched ) return false;
  var bare = ( plans ) => JSON.stringify( plans.map( ( p ) => Object.assign( {} , p , { created: "" } ) ) );
  return inline.sessions.every( ( s ) => {
    var g = grouped.sessions.find( ( x ) => x.id === s.id );
    var a = Compile.sessionPlans( inline , X , s.id , { seed: 7 } );
    var b = Compile.sessionPlans( grouped , X , s.id , { seed: 7 } );
    return bare( a ) === bare( b ) && Timing.session( inline , s ).seconds.mean === Timing.session( grouped , g ).seconds.mean;
  } );
} )()` ) );
check( "a group repeated plays all its steps, then all again" , run( `( () => {
  var d = Schema.normalise( { step_groups: [ { id: 'sg_a' , steps: [ { id: 'x' , kind: 'break' , minutes: 1 } , { id: 'y' , kind: 'scan' , minutes: 2 , repeat: 2 } ] } ] ,
    sessions: [ { id: 's' , steps: [ { id: 'g' , kind: 'group' , group: 'sg_a' , repeat: 2 } , { id: 'gone' , kind: 'group' , group: 'sg_gone' } , { id: 'off' , kind: 'group' , group: 'sg_a' , enabled: false } ] } ] } );
  return Timing.playedSteps( d.sessions[ 0 ] , d ).map( ( st ) => st.id ).join() === 'x,y,y,x,y,y' && Timing.session( d , d.sessions[ 0 ] ).seconds.mean === 600;
} )()` ) );
check( "a group holds no groups" , run( "Schema.normalise( { step_groups: [ { steps: [ { kind: 'group' , group: 'sg_x' } , { kind: 'scan' } ] } ] } ).step_groups[ 0 ].steps.map( ( s ) => s.kind ).join() === 'scan'" ) );
check( "a missing or empty group is flagged" , run( `( () => {
  var d = Schema.normalise( { step_groups: [ { id: 'sg_e' , name: 'E' } ] , sessions: [ { id: 's' , name: 'S' , steps: [ { kind: 'group' , group: 'sg_e' } , { kind: 'group' , group: 'sg_gone' } ] } ] } );
  var codes = Validate.check( d ).map( ( p ) => p.text.replace( 'problems.' , '' ) );
  return codes.includes( 'session_group_gone' ) && codes.includes( 'session_group_empty' ) && Validate.usages( d , 'step_group' , 'sg_e' ).join() === 'S';
} )()` ) );

// The Outline's participant view: the run order of every visit, drawn
// without trials, matches the plans the study compiles.
check( "visitRuns lists the runs each visit compiles, in order" , run( `( () => {
  var d = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  d.sessions.forEach( ( s ) => { s.run_order = 'shuffle'; } );
  var options = { seed: 11 , participant: '' };
  var drawn = Compile.study( d , X , options );
  var listed = Compile.visitRuns( d , options );
  return drawn.length === listed.length && drawn.length > 0 && drawn.every( ( v , i ) => v.plans.map( ( p ) => p.run.id ).join() === listed[ i ].runs.map( ( r ) => r.id ).join() );
} )()` ) );

// Folders (static/js/foldertree.js): display only, one tree per library.
check( "runs, trial types and lists keep their folders" , run( `( () => {
  var f = Schema.normalise( { run_folders: [ { id: 'rf_a' , name: 'Aim 1' } ] , trial_type_folders: [ { id: 'tf_a' , name: 'Q' } , { id: 'tf_b' , parent: 'tf_a' } ] , list_folders: [ { id: 'lf_a' } ] ,
    runs: [ { id: 'r1' , folder: 'rf_a' } , { id: 'r2' , folder: 'tf_a' } ] , trial_types: [ { id: 't1' , folder: 'tf_b' } ] , lists: [ { id: 'l1' , folder: 'lf_a' } , { id: 'l2' , folder: 'lf_gone' } ] } );
  return f.runs[ 0 ].folder === 'rf_a' && f.runs[ 1 ].folder === '' && f.trial_types[ 0 ].folder === 'tf_b' && f.trial_type_folders[ 1 ].parent === 'tf_a'
    && f.lists[ 0 ].folder === 'lf_a' && f.lists[ 1 ].folder === '' && f.session_folders.length === 0;
} )()` ) );
check( "new runs, trial types and lists are in no folder" , run( "Schema.run( 'r' ).folder === '' && Schema.trialType( 't' ).folder === '' && Schema.list( 'l' ).folder === '' && Schema.folder( 'runs' , 'F' ).id.startsWith( 'rf_' ) && Schema.folder( 'trial_types' ).id.startsWith( 'tf_' ) && Schema.folder( 'lists' ).id.startsWith( 'lf_' )" ) );
check( "folders of every kind do not change what compiles" , run( `( () => {
  var plain = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var foldered = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  Object.keys( Schema.FOLDERS ).forEach( ( library ) => {
    var folder = Schema.folder( library , 'F' );
    foldered[ Schema.FOLDERS[ library ].key ].push( folder );
    foldered[ library ].forEach( ( it ) => { it.folder = folder.id; } );
  } );
  foldered = Schema.normalise( foldered );
  var bare = ( plans ) => JSON.stringify( plans.map( ( p ) => Object.assign( {} , p , { created: "" } ) ) );
  var run0 = plain.runs[ 0 ];
  var a = Compile.runPlans( plain , X , run0.id , { seed: 7 } );
  var b = Compile.runPlans( foldered , X , run0.id , { seed: 7 } );
  return foldered.runs.every( ( r ) => r.folder ) && bare( a ) === bare( b ) && a.length > 0;
} )()` ) );
check( "a name prefix becomes a folder only when two names share it" , run( `( () => {
  var items = [ { id: 'a' , name: 'Q · Arithmetic' } , { id: 'b' , name: 'Q · Category' } , { id: 'c' , name: 'Check · Button' } , { id: 'd' , name: 'Plain' } ];
  var moves = FolderTree.prefixPlan( items );
  return moves.length === 2 && moves.every( ( m ) => m.path.join( '/' ) === 'Q' ) && moves[ 0 ].name === 'Arithmetic' && moves[ 1 ].name === 'Category';
} )()` ) );
check( "prefixes nest and only spaced separators count" , run( `( () => {
  var items = [ { id: 'a' , name: 'Aim 3 : Semantic / Story' } , { id: 'b' , name: 'Aim 3 : Semantic / Reading' } , { id: 'c' , name: 'Aim 3 : Calibration' } , { id: 'd' , name: 'A::B' } , { id: 'e' , name: 'A::C' } ];
  var moves = FolderTree.prefixPlan( items );
  var by = Object.fromEntries( moves.map( ( m ) => [ m.id , m.path.join( '/' ) + '|' + m.name ] ) );
  return by.a === 'Aim 3/Semantic|Story' && by.b === 'Aim 3/Semantic|Reading' && by.c === 'Aim 3|Calibration' && !by.d && !by.e;
} )()` ) );
check( "a second go makes no folder inside a folder of the same name" , run( `( () => {
  var items = [ { id: 'a' , name: 'Q · Arithmetic' , folder: 'tf_q' } , { id: 'b' , name: 'Q · Category' , folder: 'tf_q' } ];
  return FolderTree.prefixPlan( items , [ { id: 'tf_q' , name: 'Q' , parent: '' } ] ).length === 0;
} )()` ) );
check( "a shortened name that would clash keeps its whole name" , run( `( () => {
  var items = [ { id: 'a' , name: 'Q · Arithmetic' } , { id: 'b' , name: 'Q · Category' } , { id: 'c' , name: 'Held-out 1 · Arithmetic' } , { id: 'd' , name: 'Held-out 1 · Emotional' } ];
  var by = Object.fromEntries( FolderTree.prefixPlan( items ).map( ( m ) => [ m.id , m.path.join( '/' ) + '|' + m.name ] ) );
  return by.a === 'Q|Q · Arithmetic' && by.b === 'Q|Category' && by.c === 'Held-out 1|Held-out 1 · Arithmetic' && by.d === 'Held-out 1|Emotional';
} )()` ) );
// Session folders (static/js/sessions.js): display only.
check( "an old document has no folders and its sessions none" , run( "var nf = Schema.normalise( { sessions: [ { name: 'a' } ] } ); nf.session_folders.length === 0 && nf.sessions[ 0 ].folder === ''" ) );
check( "a session keeps its folder" , run( "var sf = Schema.normalise( { session_folders: [ { id: 'sf_a' , name: 'Pilot' } , { id: 'sf_a' , name: 'dup' } ] , sessions: [ { id: 's1' , folder: 'sf_a' } , { id: 's2' , folder: 'sf_gone' } ] } ); sf.session_folders.length === 1 && sf.session_folders[ 0 ].name === 'Pilot' && sf.sessions[ 0 ].folder === 'sf_a'" ) );
check( "a session whose folder is gone has none" , run( "sf.sessions[ 1 ].folder === ''" ) );
check( "a new session is in no folder" , run( "Schema.session( 'x' ).folder === '' && Schema.sessionFolder( 'f' ).id.startsWith( 'sf_' )" ) );
check( "a folder keeps the folder it sits in" , run( "var nest = Schema.normalise( { session_folders: [ { id: 'sf_a' } , { id: 'sf_b' , parent: 'sf_a' } , { id: 'sf_c' , parent: 'sf_b' } , { id: 'sf_d' , parent: 'sf_gone' } ] } ).session_folders; nest[ 0 ].parent === '' && nest[ 1 ].parent === 'sf_a' && nest[ 2 ].parent === 'sf_b' && nest[ 3 ].parent === ''" ) );
check( "folders that would sit inside themselves are cut loose" , run( "var loop = Schema.normalise( { session_folders: [ { id: 'sf_a' , parent: 'sf_b' } , { id: 'sf_b' , parent: 'sf_a' } , { id: 'sf_c' , parent: 'sf_c' } ] } ).session_folders; loop[ 2 ].parent === '' && loop.filter( ( f ) => f.parent === '' ).length === 2 && ( loop[ 0 ].parent === 'sf_b' ) !== ( loop[ 1 ].parent === 'sf_a' )" ) );
check( "a new folder is at the top level unless given one" , run( "Schema.sessionFolder( 'f' ).parent === '' && Schema.sessionFolder( 'f' , 'sf_x' ).parent === 'sf_x'" ) );
check( "folders do not change what a session compiles to" , run( `( () => {
  var plain = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  var foldered = Schema.normalise( JSON.parse( JSON.stringify( doc ) ) );
  foldered.session_folders = [ Schema.sessionFolder( 'F' ) ];
  foldered.sessions.forEach( ( s ) => { s.folder = foldered.session_folders[ 0 ].id; } );
  foldered = Schema.normalise( foldered );
  var last = plain.sessions[ plain.sessions.length - 1 ];
  if ( !last ) return true;
  var a = Compile.sessionPlans( plain , X , last.id , { seed: 7 } );
  var b = Compile.sessionPlans( foldered , X , last.id , { seed: 7 } );
  // When each was made is the one thing allowed to differ.
  var bare = ( plans ) => JSON.stringify( plans.map( ( p ) => Object.assign( {} , p , { created: "" } ) ) );
  return bare( a ) === bare( b ) && a.length > 0;
} )()` ) );

// Item filters: rows, all of which must match.
run( `var fdoc = Schema.normalise( { lists: [ { id: "list_f" , columns: [ { key: "cat" } , { key: "set" } ] , items: [
  { values: { cat: "a" , set: "dev" } } , { values: { cat: "a" , set: "h1" } } , { values: { cat: "b" , set: "dev" } } , { values: { cat: "c" , set: "dev" } } ] } ] ,
  trial_types: [ { list: "list_f" , filter: { column: "cat" , values: [ "a" ] } } ] } );
  var flist = fdoc.lists[ 0 ]; var ftt = fdoc.trial_types[ 0 ];` );
check( "an old single filter becomes one row" , run( "JSON.stringify( ftt.filters ) === JSON.stringify( [ { column: 'cat' , values: [ 'a' ] } ] ) && ftt.filter === undefined" ) );
check( "an old single filter still draws the same items" , run( "Compile.itemsFor( ftt , flist ).length" ) === 2 );
check( "filter rows all have to match" , run( "ftt.filters.push( { column: 'set' , values: [ 'dev' ] } ); Compile.itemsFor( ftt , flist ).length" ) === 1 );
check( "a row's values are any of them" , run( "ftt.filters[ 0 ].values.push( 'b' ); Compile.itemsFor( ftt , flist ).length" ) === 2 );
check( "a row with no values lets everything through" , run( "ftt.filters[ 1 ].values = []; Compile.itemsFor( ftt , flist ).length" ) === 3 );
check( "skipping a row counts without it" , run( "ftt.filters[ 1 ].values = [ 'h1' ]; Compile.itemsFor( ftt , flist , 0 ).length" ) === 1 );
check( "two rows on one column keep the first" , run( "Schema.normalise( { trial_types: [ { filters: [ { column: 'cat' , values: [ 'a' ] } , { column: 'cat' , values: [ 'b' ] } ] } ] } ).trial_types[ 0 ].filters.length" ) === 1 );
check( "a gone column in any row is an error" , run( "ftt.filters.push( { column: 'gone' , values: [] } ); Validate.check( fdoc ).some( ( p ) => p.text === 'problems.trial_filter_gone' )" ) );

if ( failures.length ) {
  console.log( failures.join( "\n" ) );
  process.exit( 1 );
}
