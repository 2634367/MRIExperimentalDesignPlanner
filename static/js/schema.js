// The shape of an experiment document, and the one place its defaults live.
//
// An experiment is one JSON document. Everything in it refers to everything
// else by id, never by name or by position, so renaming a trial type or
// reordering a list cannot break what uses it:
//
//   meta         investigator, institution, design_id: who the exports say it is
//   scanner      tr, trigger_key, dummy_volumes, t0 (what the run clock starts on)
//   display      background, text_color, font, text_height, aspect
//   fixation     layers[]: the one fixation mark, which a "fixation" layer shows
//   jitter       mode, p, scale, cap_trs: how a jittered phase waits unless it says otherwise
//   schedule     seed, shuffled_at, shuffled_by, per_participant: the locked order (seed 0: none yet)
//   keys         quit / advance key names (PsychoPy's names)
//   budget       hours_available, participants, count_overhead,
//                sessions_per_week, weeks_available (0: not set)
//   hrf          the double-gamma response every graph models (static/js/hrf.js)
//   media[]      pictures: { id (sha256), name, ext, w, h, ... }, and sounds: { id, name, ext "wav", seconds, rate, channels, ... }
//   lists[]      prompt lists: { columns[{ key, label, type }], items[{ id, values{} }] }
//   trial_types[] { list, filters[{ column, values[] }] (all must match), order, balance_by, no_repeat (run|session|study|none),
//                  phases[{ duration, layers[], response{ keys, ends_phase, correct }, modelled }] }
//   runs[]       { tr, dummy_volumes (0 / -1: the scanner's), card, instructions, lead_in, lead_out,
//                  block_order (listed|shuffle|rotate),
//                  blocks[{ mix[{ trial_type, count }], repeat, order, pinned, rest_after }] }
//   sessions[]   { count, auto_break_minutes, run_order (listed|shuffle|rotate),
//                  steps[{ kind: run|scan|break|group, run, group, name, minutes, card, repeat, pinned }],
//                  estimate{ minutes, outline[{ kind, name, minutes, card_label }] } (derived, see Days.estimate) }
//   step_groups[] { name, notes, steps[] (as a session's, but never kind group) }: steps kept once
//                and played wherever a session step of kind group names them (Timing.playedSteps)
//   session_folders[], run_folders[], trial_type_folders[], list_folders[]
//                { id, name, parent }: one folder tree per library (FOLDERS). Sessions, runs, trial
//                types and lists each name theirs in a "folder" field ("" for none). Display only.
//   order[]      session ids, one per visit, in the order each participant does them (static/js/order.js).
//                While it holds anything, a session's count is how often it appears here, and
//                Auto-fill books in this order; empty, the counts are the sessions' own.
//   calendar     { timezone, location, participant_title, participant_note,
//                  participants[{ id, label, notes }],
//                  bookings[{ id, date, start, minutes (0: the session's estimate), participant, session,
//                             visit (0: count it), status: planned|done|cancelled, notes }],
//                  day_notes{ date: text }, autofill{ start_date, weekdays[], slots[], min_gap_days, per_day_max } }
//   figures[]    { name, trial_types[] (ids, panel order), columns, one_trial, trim_lead_in,
//                  same_scale, notes, color_key, show_calc, show_jitter }: the Figure builder's saved grids of response charts
//
// A phase that is "modelled" is one regressor in the HRF analysis (the
// trial's name plus the phase's), so each trial type is its own condition.
// auto_break_minutes puts a break between two run steps that sit directly
// next to each other; 0 means none.
//
// card (on a run or a scan step) is a scanner card from the shared library
// (static/js/scanners.js): its id plus a snapshot { label, tr, seconds } of
// what was taken from it, copied into tr / minutes too, so nothing else needs
// the library to read the document.
//
// A layer's text and picture may be a literal or "{column}", filled from the
// trial's prompt item when the run is compiled (static/js/compile.js). A
// layer whose value comes out empty is simply not drawn, which is how one
// trial type serves items with and without a picture.
//
// A trial type's filter narrows its list to the items whose column holds one
// of values (an empty column means every item), so several trial types can
// draw different parts of one list and still never repeat an item between
// them.
//
// A jittered duration with inherit set takes its kind, p, scale and cap from
// doc.jitter; only its window (min, max) is its own. normalise() copies those
// values in on every change, so nothing that reads a duration has to know
// where they came from, and an inherited duration can never disagree with the
// design's setting.
//
// A "fixation" layer holds nothing of its own: it shows doc.fixation, and
// compile.js swaps it for those layers, so a run plan never sees one.
//
// normalise() fills in anything missing, so every other file can read any
// field without checking it exists; migrate() is where a future format
// change upgrades an older document.
const Schema = {
  FORMAT_VERSION: 3,
  DURATION_KINDS: [ "fixed" , "geometric" , "uniform" , "exponential" ],
  // How a phase is jittered unless it says otherwise: the truncated geometric
  // (static/js/timing.js), which gives the participant nothing to anticipate.
  DEFAULT_JITTER: "geometric",
  JITTER_MODES: [ "geometric" , "uniform" , "exponential" ],
  LAYER_KINDS: [ "text" , "image" , "shape" , "fixation" , "sound" ],
  // What the run clock starts on. Which is right depends on the scanner:
  //   last_dummy     the last dummy pulse
  //   after_dummies  the pulse after it, where a pulse marks the start of its
  //                  volume, so that one is the first volume kept
  //   first_pulse    the very first, where none come during the dummy volumes
  T0_MODES: [ "last_dummy" , "after_dummies" , "first_pulse" ],
  SHAPES: [ "circle" , "square" , "triangle" , "diamond" , "cross" , "polygon" ],
  COLUMN_TYPES: [ "text" , "image" , "sound" , "number" ],
  STEP_KINDS: [ "run" , "scan" , "break" , "group" ],
  // Repeats: how far a trial type keeps from showing an item again. "study"
  // shows every item once before any repeats, over all of a participant's
  // visits. "none" draws each trial on its own.
  NO_REPEAT: [ "run" , "session" , "study" , "none" ],
  // How a run orders its blocks, and a session its runs, on each visit.
  ARRANGE: [ "listed" , "shuffle" , "rotate" ],
  // Folders, one tree per library. Each library's items name their folder
  // in a "folder" field; the key is where the library's folders are kept and
  // prefix starts their ids. Folders only group things for the eye: they
  // never change what compiles.
  FOLDERS: {
    sessions: { key: "session_folders" , prefix: "sf" },
    runs: { key: "run_folders" , prefix: "rf" },
    trial_types: { key: "trial_type_folders" , prefix: "tf" },
    lists: { key: "list_folders" , prefix: "lf" },
  },
  BOOKING_STATUSES: [ "planned" , "done" , "cancelled" ],
  // The canonical (SPM-style) double gamma, and the range each slider allows.
  HRF_DEFAULTS: { peak_delay: 6 , peak_dispersion: 1 , undershoot_delay: 16 , undershoot_dispersion: 1 , undershoot_ratio: 6 , span: 32 },
  HRF_RANGES: {
    peak_delay: [ 2 , 14 , 0.1 ] , peak_dispersion: [ 0.3 , 3 , 0.05 ] ,
    undershoot_delay: [ 6 , 34 , 0.5 ] , undershoot_dispersion: [ 0.3 , 3 , 0.05 ] ,
    undershoot_ratio: [ 1 , 24 , 0.5 ] , span: [ 12 , 120 , 1 ],
  },

  uid( prefix ) {
    const bytes = new Uint8Array( 6 );
    crypto.getRandomValues( bytes );
    return ( prefix || "x" ) + "_" + Array.from( bytes , ( b ) => b.toString( 36 ).padStart( 2 , "0" ) ).join( "" ).slice( 0 , 9 );
  },

  // A column key from its label: what {key} templates are written with.
  columnKey( label , taken ) {
    let base = String( label || "" ).toLowerCase().replace( /[^a-z0-9]+/g , "_" ).replace( /^_+|_+$/g , "" ) || "column";
    if ( /^[0-9]/.test( base ) ) base = "c_" + base;
    let key = base;
    let n = 2;
    while ( ( taken || [] ).includes( key ) ) key = base + "_" + n++;
    return key;
  },

  blank( name ) {
    return this.normalise( { name: name || "" , format_version: this.FORMAT_VERSION } );
  },

  // -- factories: a new thing of each kind, with its defaults -------------

  textLayer( text , height ) {
    return { id: this.uid( "l" ) , kind: "text" , text: text == null ? "" : text , pos: [ 0 , 0 ] , height: height || 0.06 , color: "" , wrap: 1.2 , bold: false };
  },
  imageLayer( media ) {
    return { id: this.uid( "l" ) , kind: "image" , media: media || "" , pos: [ 0 , 0 ] , height: 0.4 , fit: false };
  },
  shapeLayer( shape ) {
    return { id: this.uid( "l" ) , kind: "shape" , shape: shape || "circle" , sides: 5 , pos: [ 0 , 0 ] , size: 0.1 , color: "" , fill: true , ori: 0 , line_width: 3 };
  },
  // Heard, not drawn: a file from the library (or the item's sound column),
  // or a tone. It starts with its screen and stops with it.
  soundLayer( media ) {
    return { id: this.uid( "l" ) , kind: "sound" , source: "file" , media: media || "" , frequency: 440 , seconds: 0.2 , volume: 1 };
  },
  // Whether a doc.media entry is a sound; the rest are pictures.
  isSound( entry ) {
    return entry.ext === "wav";
  },
  // A column whose values are media ids, which mean nothing as text.
  isMediaColumn( column ) {
    return column.type === "image" || column.type === "sound";
  },
  fixationLayer() {
    return { id: this.uid( "l" ) , kind: "fixation" };
  },
  // A screen showing the design's fixation mark.
  fixation() {
    return [ this.fixationLayer() ];
  },
  // What the mark itself is until the design says otherwise.
  fixationMark() {
    return [ this.textLayer( "+" , 0.08 ) ];
  },
  column( label , type , taken ) {
    return { key: this.columnKey( label , taken ) , label: label || "" , type: type || "text" };
  },
  list( name ) {
    return {
      id: this.uid( "list" ) , name: name || "" ,
      columns: [ this.column( "Text" , "text" ) , this.column( "Image" , "image" , [ "text" ] ) ],
      items: [] , folder: "",
    };
  },
  item( values ) {
    return { id: this.uid( "i" ) , values: Object.assign( {} , values || {} ) };
  },
  duration( kind , a , b ) {
    if ( kind === "fixed" || kind === undefined ) return { kind: "fixed" , value: a == null ? 1 : a , min: 2 , max: 6 , p: 0.5 , scale: 0.5 , cap_trs: 0 , snap_to_tr: false , inherit: false };
    return { kind: kind , value: 1 , min: a == null ? 2 : a , max: b == null ? 6 : b , p: 0.5 , scale: 0.5 , cap_trs: 0 , snap_to_tr: false , inherit: false };
  },
  // A jittered duration, min a to max b, that follows the design's jitter.
  jittered( a , b ) {
    return Object.assign( this.duration( this.DEFAULT_JITTER , a , b ) , { inherit: true } );
  },
  phase( name , duration , layers ) {
    return { id: this.uid( "ph" ) , name: name || "" , duration: duration || this.duration( "fixed" , 1 ) , layers: layers || [] , response: { keys: [] , ends_phase: false , correct: { column: "" , key: "" , map: {} } } , modelled: false };
  },
  trialType( name ) {
    return {
      id: this.uid( "tt" ) , name: name || "" , color: "#4c78a8" , notes: "" , folder: "" ,
      list: "" , filters: [] , order: "shuffle" , balance_by: "" , balance_pct: 50 , no_repeat: "session" ,
      phases: [
        this.phase( "Fixation" , this.jittered( 2 , 6 ) , this.fixation() ),
        this.phase( "Prompt" , this.duration( "fixed" , 4 ) , [ this.textLayer( "{text}" ) ] ),
      ],
    };
  },
  screen( seconds , layers ) {
    return { seconds: seconds == null ? 10 : seconds , layers: layers || this.fixation() };
  },
  block( trialType ) {
    return {
      id: this.uid( "b" ) , name: "" , repeat: 1 , order: "shuffle" , pinned: false ,
      mix: trialType ? [ { trial_type: trialType , count: 10 } ] : [] ,
      rest_after: this.screen( 0 ),
    };
  },
  run( name , trialType ) {
    return {
      id: this.uid( "run" ) , name: name || "" , notes: "" , folder: "" , tr: 0 , dummy_volumes: -1 , card: null ,
      instructions: { enabled: true , layers: [ this.textLayer( "" , 0.05 ) ] },
      lead_in: this.screen( 10 ) , lead_out: this.screen( 10 ) , block_order: "listed" ,
      blocks: [ this.block( trialType ) ],
    };
  },
  step( kind , run ) {
    return { id: this.uid( "st" ) , kind: kind || "run" , run: run || "" , group: "" , name: "" , minutes: 5 , card: null , enabled: true , repeat: 1 , pinned: false };
  },
  // Steps several sessions share (the scanner setup, say), kept once. A
  // session step of kind "group" plays the group's steps right there, as if
  // they were written into the session; a group holds no groups.
  stepGroup( name ) {
    return { id: this.uid( "sg" ) , name: name || "" , notes: "" , steps: [] };
  },
  session( name , run ) {
    return {
      id: this.uid( "ses" ) , name: name || "" , count: 1 , notes: "" , auto_break_minutes: 0 , run_order: "listed" ,
      steps: [ Object.assign( this.step( "break" ) , { minutes: 10 } ) , ...( run ? [ this.step( "run" , run ) ] : [] ) ],
      folder: "",
    };
  },
  // A folder in one library (a key of FOLDERS). It only groups things for
  // the eye: an item names its folder, and the library keeps its own order
  // whatever folder each item is in. (The ses- label counts visits, from
  // doc.order or the session counts, never folders.) A folder names the
  // folder it sits in as its parent ("" for the top level), so folders nest
  // to any depth.
  folder( library , name , parent ) {
    return { id: this.uid( this.FOLDERS[ library ].prefix ) , name: name || "" , parent: parent || "" };
  },
  sessionFolder( name , parent ) {
    return this.folder( "sessions" , name , parent );
  },
  // Someone who comes to the scanner, known only by their BIDS label.
  participant( label ) {
    return { id: this.uid( "par" ) , label: label || "" , notes: "" };
  },
  // One visit on the calendar: who does which session, when.
  booking( date , start , participant , session ) {
    return { id: this.uid( "bk" ) , date: date || "" , start: start || "09:00" , minutes: 0 , participant: participant || "" , session: session || "" , visit: 0 , status: "planned" , notes: "" };
  },

  // -- normalise: every field present, every value the right type ---------

  normalise( input ) {
    const doc = this.migrate( input && typeof input === "object" ? input : {} );
    const num = ( value , fallback , low , high ) => {
      const n = Number( value );
      if ( !Number.isFinite( n ) ) return fallback;
      return Math.min( high == null ? Infinity : high , Math.max( low == null ? -Infinity : low , n ) );
    };
    const str = ( value , fallback ) => ( typeof value === "string" ? value : fallback == null ? "" : fallback );
    const arr = ( value ) => ( Array.isArray( value ) ? value : [] );
    const id = ( value , prefix ) => ( typeof value === "string" && value ? value : this.uid( prefix ) );
    const keys = ( value , fallback ) => {
      const list = Array.isArray( value ) ? value : typeof value === "string" ? value.split( /[\s,]+/ ) : fallback;
      return list.map( ( k ) => String( k ).trim() ).filter( ( k ) => /^[A-Za-z0-9_]{1,20}$/.test( k ) );
    };
    // The key a phase expects, to score a response right or wrong: one fixed
    // key (column ""), or the key each value of a list column stands for
    // (answer: yes -> 1, no -> 2). key "" with column "" scores nothing.
    const correct = ( value ) => {
      const column = value && /^[a-z_][a-z0-9_]*$/.test( value.column ) ? value.column : "";
      const one = ( k ) => ( typeof k === "string" && /^[A-Za-z0-9_]{1,20}$/.test( k ) ? k : "" );
      const map = {};
      if ( column && value.map && typeof value.map === "object" ) {
        Object.keys( value.map ).slice( 0 , 200 ).forEach( ( v ) => { if ( one( value.map[ v ] ) ) map[ v ] = value.map[ v ]; } );
      }
      return { column: column , key: column ? "" : one( value && value.key ) , map: map };
    };
    const pos = ( value ) => ( Array.isArray( value ) && value.length === 2 ? [ num( value[ 0 ] , 0 , -10 , 10 ) , num( value[ 1 ] , 0 , -10 , 10 ) ] : [ 0 , 0 ] );

    const layer = ( raw ) => {
      const kind = this.LAYER_KINDS.includes( raw && raw.kind ) ? raw.kind : "text";
      if ( kind === "fixation" ) return { id: id( raw && raw.id , "l" ) , kind: kind };
      if ( kind === "sound" ) {
        const sound = Object.assign( this.soundLayer() , raw );
        return {
          id: id( raw.id , "l" ) , kind: kind , source: sound.source === "tone" ? "tone" : "file" , media: str( sound.media ),
          frequency: num( sound.frequency , 440 , 20 , 20000 ) , seconds: num( sound.seconds , 0.2 , 0.01 , 3600 ) , volume: num( sound.volume , 1 , 0 , 1 ),
        };
      }
      const base = kind === "image" ? this.imageLayer() : kind === "shape" ? this.shapeLayer() : this.textLayer();
      const out = Object.assign( base , raw || {} , { id: id( raw && raw.id , "l" ) , kind: kind , pos: pos( raw && raw.pos ) } );
      if ( kind === "text" ) {
        out.text = str( out.text );
        out.height = num( out.height , 0.06 , 0.001 , 2 );
        out.wrap = num( out.wrap , 1.2 , 0.01 , 10 );
        out.bold = Boolean( out.bold );
        out.color = str( out.color );
      } else if ( kind === "image" ) {
        out.media = str( out.media );
        out.height = num( out.height , 0.4 , 0.001 , 4 );
        out.fit = Boolean( out.fit );
      } else {
        out.shape = this.SHAPES.includes( out.shape ) ? out.shape : "circle";
        out.sides = Math.round( num( out.sides , 5 , 3 , 64 ) );
        out.size = num( out.size , 0.1 , 0.001 , 4 );
        out.fill = out.fill !== false;
        out.ori = num( out.ori , 0 , -360 , 360 );
        out.line_width = num( out.line_width , 3 , 0.1 , 50 );
        out.color = str( out.color );
      }
      return out;
    };
    const layers = ( value ) => arr( value ).slice( 0 , 32 ).map( layer );
    const jitter = {
      mode: this.JITTER_MODES.includes( doc.jitter && doc.jitter.mode ) ? doc.jitter.mode : this.DEFAULT_JITTER,
      p: num( doc.jitter && doc.jitter.p , 0.5 , 0.02 , 0.98 ),
      scale: num( doc.jitter && doc.jitter.scale , 0.5 , 0.05 , 5 ),
      cap_trs: Math.round( num( doc.jitter && doc.jitter.cap_trs , 0 , 0 , 1000 ) ),
    };
    const duration = ( raw ) => {
      const d = Object.assign( this.duration( "fixed" ) , raw || {} );
      d.kind = this.DURATION_KINDS.includes( d.kind ) ? d.kind : "fixed";
      d.inherit = Boolean( d.inherit ) && d.kind !== "fixed";
      if ( d.inherit ) Object.assign( d , { kind: jitter.mode , p: jitter.p , scale: jitter.scale , cap_trs: jitter.cap_trs } );
      d.value = num( d.value , 1 , 0 , 3600 );
      d.min = num( d.min , 2 , 0 , 3600 );
      d.max = Math.max( d.min , num( d.max , 6 , 0 , 3600 ) );
      d.p = num( d.p , 0.5 , 0.02 , 0.98 );
      d.scale = num( d.scale , 0.5 , 0.05 , 5 );
      d.cap_trs = Math.round( num( d.cap_trs , 0 , 0 , 1000 ) );
      d.snap_to_tr = Boolean( d.snap_to_tr );
      return d;
    };
    // A scanner card a run or scan step uses: its id in the shared library,
    // and a snapshot of what was taken from it (see Scanners.ref).
    const cardRef = ( raw ) => ( raw && typeof raw === "object" && typeof raw.id === "string" && raw.id ? {
      id: raw.id.slice( 0 , 120 ) , label: str( raw.label ).slice( 0 , 200 ) ,
      tr: num( raw.tr , 0 , 0 , 30 ) , seconds: num( raw.seconds , 0 , 0 , 86400 ),
      volume_bytes: num( raw.volume_bytes , 0 , 0 , 1e12 ),
      tr_ms: num( raw.tr_ms , 0 , 0 , 100000 ) , te_ms: num( raw.te_ms , 0 , 0 , 100000 ) , voxel: str( raw.voxel ).slice( 0 , 60 ) , slices: str( raw.slices ).slice( 0 , 20 ),
      mb: str( raw.mb ).slice( 0 , 20 ) , flip: str( raw.flip ).slice( 0 , 20 ) , sequence: str( raw.sequence ).slice( 0 , 120 ),
    } : null );
    const screen = ( raw , seconds ) => ( {
      seconds: num( raw && raw.seconds , seconds , 0 , 3600 ),
      layers: raw && Array.isArray( raw.layers ) ? layers( raw.layers ) : this.fixation(),
    } );

    // A lead-in or lead-out: a screen that may also be jittered, in which case
    // jitter is its duration and seconds only what it goes back to.
    const lead = ( raw , seconds ) => Object.assign( screen( raw , seconds ) , {
      jitter: raw && raw.jitter && this.DURATION_KINDS.includes( raw.jitter.kind ) && raw.jitter.kind !== "fixed" ? duration( raw.jitter ) : null,
    } );

    // What Days.estimate wrote: a session's length and its steps, kept so the
    // server can put them in a calendar feed without timing anything itself.
    const estimate = ( raw ) => ( {
      minutes: Math.round( num( raw && raw.minutes , 0 , 0 , 100000 ) ),
      outline: arr( raw && raw.outline ).slice( 0 , 500 ).map( ( o ) => ( {
        kind: [ "run" , "scan" , "break" ].includes( o && o.kind ) ? o.kind : "break",
        name: str( o && o.name ).slice( 0 , 200 ),
        minutes: Math.round( num( o && o.minutes , 0 , 0 , 100000 ) * 10 ) / 10,
        card_label: str( o && o.card_label ).slice( 0 , 200 ),
      } ) ),
    } );

    // One step of a session (or, with groups false, of a step group).
    const sessionStep = ( step , groups ) => ( {
      id: id( step && step.id , "st" ) ,
      kind: this.STEP_KINDS.includes( step && step.kind ) && ( groups || step.kind !== "group" ) ? step.kind : "break" ,
      run: str( step && step.run ) , group: str( step && step.group ) , name: str( step && step.name ) ,
      minutes: num( step && step.minutes , 5 , 0 , 1440 ),
      card: step && step.kind === "scan" ? cardRef( step.card ) : null,
      enabled: !( step && step.enabled === false ),
      repeat: Math.round( num( step && step.repeat , 1 , 1 , 100 ) ),
      pinned: Boolean( step && step.pinned ),
    } );

    const out = {
      format_version: this.FORMAT_VERSION,
      name: str( doc.name ),
      notes: str( doc.notes ),
      meta: {
        investigator: str( doc.meta && doc.meta.investigator ).slice( 0 , 200 ),
        institution: str( doc.meta && doc.meta.institution ).slice( 0 , 200 ),
        design_id: str( doc.meta && doc.meta.design_id ).slice( 0 , 200 ),
      },
      scanner: {
        tr: num( doc.scanner && doc.scanner.tr , 2 , 0.05 , 30 ),
        trigger_key: keys( doc.scanner && doc.scanner.trigger_key , [ "5" ] )[ 0 ] || "5",
        dummy_volumes: Math.round( num( doc.scanner && doc.scanner.dummy_volumes , 4 , 0 , 1000 ) ),
        t0: this.T0_MODES.includes( doc.scanner && doc.scanner.t0 ) ? doc.scanner.t0 : this.T0_MODES[ 0 ],
      },
      display: {
        background: this.color( doc.display && doc.display.background , "#000000" ),
        text_color: this.color( doc.display && doc.display.text_color , "#ffffff" ),
        font: str( doc.display && doc.display.font , "Arial" ) || "Arial",
        aspect: num( doc.display && doc.display.aspect , 1.6 , 0.5 , 4 ),
      },
      // The mark cannot show itself, or compile would never finish, and it is a mark, not a sound.
      fixation: {
        layers: doc.fixation && Array.isArray( doc.fixation.layers ) ? layers( doc.fixation.layers ).filter( ( l ) => l.kind !== "fixation" && l.kind !== "sound" ) : this.fixationMark(),
      },
      jitter: jitter,
      // One seed decides every jitter and item, so it is the whole lock.
      schedule: {
        seed: Math.round( num( doc.schedule && doc.schedule.seed , 0 , 0 , 1e9 ) ),
        shuffled_at: str( doc.schedule && doc.schedule.shuffled_at ).slice( 0 , 40 ),
        shuffled_by: str( doc.schedule && doc.schedule.shuffled_by ).slice( 0 , 200 ),
        // Each participant's order comes from the seed and their label.
        per_participant: !( doc.schedule && doc.schedule.per_participant === false ),
      },
      keys: {
        quit: keys( doc.keys && doc.keys.quit , [ "escape" ] ),
        advance: keys( doc.keys && doc.keys.advance , [ "space" ] ),
      },
      hrf: Object.fromEntries( Object.entries( this.HRF_DEFAULTS ).map( ( [ k , v ] ) =>
        [ k , num( doc.hrf && doc.hrf[ k ] , v , this.HRF_RANGES[ k ][ 0 ] , this.HRF_RANGES[ k ][ 1 ] ) ] ) ),
      budget: {
        hours_available: num( doc.budget && doc.budget.hours_available , 10 , 0 , 100000 ),
        participants: Math.round( num( doc.budget && doc.budget.participants , 1 , 0 , 100000 ) ),
        count_overhead: !( doc.budget && doc.budget.count_overhead === false ),
        sessions_per_week: num( doc.budget && doc.budget.sessions_per_week , 0 , 0 , 1000 ),
        weeks_available: num( doc.budget && doc.budget.weeks_available , 0 , 0 , 1000 ),
      },
      // Warnings only, and 0 means none: see Validate.check.
      limits: {
        max_run_minutes: num( doc.limits && doc.limits.max_run_minutes , 0 , 0 , 1440 ),
        max_session_minutes: num( doc.limits && doc.limits.max_session_minutes , 0 , 0 , 1440 ),
        max_runs_per_session: Math.round( num( doc.limits && doc.limits.max_runs_per_session , 0 , 0 , 1000 ) ),
      },
      media: arr( doc.media ).filter( ( m ) => m && /^[0-9a-f]{64}$/.test( m.id ) ).map( ( m ) => ( this.isSound( m ) ? {
        id: m.id , name: str( m.name , m.id.slice( 0 , 10 ) ) , ext: "wav" , mime: str( m.mime ) ,
        seconds: num( m.seconds , 0 , 0 ) , rate: num( m.rate , 48000 , 1 ) , channels: num( m.channels , 1 , 1 , 2 ) , size: num( m.size , 0 , 0 ),
      } : {
        id: m.id , name: str( m.name , m.id.slice( 0 , 10 ) ) , ext: str( m.ext , "png" ) , mime: str( m.mime ) ,
        w: Math.round( num( m.w , 1 , 1 ) ) , h: Math.round( num( m.h , 1 , 1 ) ) , size: num( m.size , 0 , 0 ) , source_url: str( m.source_url ),
      } ) ),
      lists: arr( doc.lists ).map( ( list ) => {
        const columns = [];
        arr( list && list.columns ).forEach( ( c ) => {
          const key = c && typeof c.key === "string" && /^[a-z_][a-z0-9_]*$/.test( c.key ) && !columns.some( ( x ) => x.key === c.key )
            ? c.key : this.columnKey( c && c.label , columns.map( ( x ) => x.key ) );
          columns.push( { key: key , label: str( c && c.label , key ) , type: this.COLUMN_TYPES.includes( c && c.type ) ? c.type : "text" } );
        } );
        return {
          id: id( list && list.id , "list" ) , name: str( list && list.name ) , notes: str( list && list.notes ) ,
          folder: str( list && list.folder ) ,
          columns: columns,
          items: arr( list && list.items ).map( ( item ) => {
            const values = {};
            columns.forEach( ( c ) => {
              const v = item && item.values ? item.values[ c.key ] : undefined;
              values[ c.key ] = v == null ? "" : String( v );
            } );
            return { id: id( item && item.id , "i" ) , values: values };
          } ),
        };
      } ),
      trial_types: arr( doc.trial_types ).map( ( tt ) => ( {
        id: id( tt && tt.id , "tt" ) , name: str( tt && tt.name ) , notes: str( tt && tt.notes ) ,
        folder: str( tt && tt.folder ) ,
        color: this.color( tt && tt.color , "#4c78a8" ) ,
        list: str( tt && tt.list ) ,
        filters: this.filters( tt ) ,
        order: [ "shuffle" , "sequential" ].includes( tt && tt.order ) ? tt.order : "shuffle" ,
        balance_by: str( tt && tt.balance_by ) ,
        balance_pct: num( tt && tt.balance_pct , 50 , 0 , 100 ) ,
        no_repeat: this.NO_REPEAT.includes( tt && tt.no_repeat ) ? tt.no_repeat : "session" ,
        phases: arr( tt && tt.phases ).map( ( ph ) => ( {
          id: id( ph && ph.id , "ph" ) , name: str( ph && ph.name ) ,
          duration: duration( ph && ph.duration ) ,
          layers: layers( ph && ph.layers ) ,
          response: {
            keys: keys( ph && ph.response && ph.response.keys , [] ) , ends_phase: Boolean( ph && ph.response && ph.response.ends_phase ) ,
            correct: correct( ph && ph.response && ph.response.correct ) ,
          },
          modelled: Boolean( ph && ph.modelled ),
        } ) ),
      } ) ),
      runs: arr( doc.runs ).map( ( run ) => ( {
        id: id( run && run.id , "run" ) , name: str( run && run.name ) , notes: str( run && run.notes ) ,
        folder: str( run && run.folder ) ,
        tr: num( run && run.tr , 0 , 0 , 30 ) ,
        dummy_volumes: Math.round( num( run && run.dummy_volumes , -1 , -1 , 1000 ) ) ,
        card: cardRef( run && run.card ) ,
        instructions: {
          enabled: !( run && run.instructions && run.instructions.enabled === false ),
          layers: run && run.instructions && Array.isArray( run.instructions.layers ) ? layers( run.instructions.layers ) : [ this.textLayer( "" , 0.05 ) ],
        },
        lead_in: lead( run && run.lead_in , 10 ) ,
        lead_out: lead( run && run.lead_out , 10 ) ,
        block_order: this.ARRANGE.includes( run && run.block_order ) ? run.block_order : "listed" ,
        blocks: arr( run && run.blocks ).map( ( block ) => ( {
          id: id( block && block.id , "b" ) , name: str( block && block.name ) ,
          repeat: Math.round( num( block && block.repeat , 1 , 1 , 1000 ) ) ,
          order: [ "shuffle" , "fixed" , "alternate" ].includes( block && block.order ) ? block.order : "shuffle" ,
          pinned: Boolean( block && block.pinned ) ,
          mix: arr( block && block.mix ).map( ( m ) => ( { trial_type: str( m && m.trial_type ) , count: Math.round( num( m && m.count , 1 , 0 , 10000 ) ) } ) ) ,
          rest_after: screen( block && block.rest_after , 0 ),
        } ) ),
      } ) ),
      sessions: arr( doc.sessions ).map( ( session ) => ( {
        id: id( session && session.id , "ses" ) , name: str( session && session.name ) , notes: str( session && session.notes ) ,
        count: Math.round( num( session && session.count , 1 , 0 , 1000 ) ) ,
        auto_break_minutes: num( session && session.auto_break_minutes , 0 , 0 , 240 ) ,
        run_order: this.ARRANGE.includes( session && session.run_order ) ? session.run_order : "listed" ,
        folder: str( session && session.folder ) ,
        steps: arr( session && session.steps ).map( ( step ) => sessionStep( step , true ) ),
        estimate: estimate( session && session.estimate ),
      } ) ),
      // A group's own steps may be runs, scans and breaks, never groups.
      step_groups: arr( doc.step_groups ).map( ( group ) => ( {
        id: id( group && group.id , "sg" ) , name: str( group && group.name ) , notes: str( group && group.notes ) ,
        steps: arr( group && group.steps ).filter( ( step ) => !( step && step.kind === "group" ) ).map( ( step ) => sessionStep( step , false ) ),
      } ) ),
    };
    // Folders, one tree per library, each id once; an item whose folder is
    // gone has none. A folder whose parent is gone, or that would sit inside
    // itself, goes to the top level.
    Object.keys( this.FOLDERS ).forEach( ( library ) => {
      const { key , prefix } = this.FOLDERS[ library ];
      out[ key ] = arr( doc[ key ] ).map( ( f ) => ( { id: id( f && f.id , prefix ) , name: str( f && f.name ) , parent: str( f && f.parent ) } ) )
        .filter( ( f , i , all ) => all.findIndex( ( g ) => g.id === f.id ) === i );
      const folderIds = new Set( out[ key ].map( ( f ) => f.id ) );
      const parentOf = new Map( out[ key ].map( ( f ) => [ f.id , f.parent ] ) );
      out[ key ].forEach( ( f ) => {
        if ( !folderIds.has( f.parent ) ) f.parent = "";
        parentOf.set( f.id , f.parent );
        const seen = new Set( [ f.id ] );
        for ( let up = f.parent ; up ; up = parentOf.get( up ) ) {
          if ( seen.has( up ) ) {
            f.parent = "";
            parentOf.set( f.id , "" );
            break;
          }
          seen.add( up );
        }
      } );
      out[ library ].forEach( ( item ) => { if ( !folderIds.has( item.folder ) ) item.folder = ""; } );
    } );
    // The visit order keeps only sessions that still exist; while it holds
    // anything, it is what the counts are.
    const sessionIds = new Set( out.sessions.map( ( s ) => s.id ) );
    out.order = arr( doc.order ).filter( ( s ) => typeof s === "string" && sessionIds.has( s ) );
    if ( out.order.length ) {
      const times = {};
      out.order.forEach( ( s ) => { times[ s ] = ( times[ s ] || 0 ) + 1; } );
      out.sessions.forEach( ( s ) => { s.count = times[ s.id ] || 0; } );
    }
    // A figure keeps only trial types that still exist, each once.
    const typeIds = new Set( out.trial_types.map( ( tt ) => tt.id ) );
    out.figures = arr( doc.figures ).map( ( fig ) => ( {
      id: id( fig && fig.id , "fig" ) , name: str( fig && fig.name ) ,
      trial_types: arr( fig && fig.trial_types ).filter( ( t , i , all ) => typeIds.has( t ) && all.indexOf( t ) === i ),
      columns: Math.round( num( fig && fig.columns , 2 , 1 , 4 ) ),
      one_trial: !( fig && fig.one_trial === false ),
      trim_lead_in: !( fig && fig.trim_lead_in === false ),
      same_scale: !( fig && fig.same_scale === false ),
      notes: !( fig && fig.notes === false ),
      color_key: !( fig && fig.color_key === false ),
      show_calc: !( fig && fig.show_calc === false ),
      show_jitter: !( fig && fig.show_jitter === false ),
    } ) );
    out.calendar = this.calendar( doc.calendar , { num: num , str: str , arr: arr , id: id } );
    return out;
  },

  // The Days screen's calendar. Bookings whose participant or session is gone
  // stay (Validate flags them): deleting a session must not quietly erase
  // somebody's appointment.
  calendar( raw , h ) {
    const c = raw && typeof raw === "object" ? raw : {};
    const date = ( v ) => ( typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test( v ) ? v : "" );
    const time = ( v , fallback ) => {
      const m = typeof v === "string" && v.match( /^(\d{1,2}):(\d{2})$/ );
      if ( !m || Number( m[ 1 ] ) > 23 || Number( m[ 2 ] ) > 59 ) return fallback;
      return m[ 1 ].padStart( 2 , "0" ) + ":" + m[ 2 ];
    };
    const zone = typeof c.timezone === "string" && /^[A-Za-z0-9_+\-\/]{1,64}$/.test( c.timezone ) ? c.timezone : "";
    const participants = h.arr( c.participants ).slice( 0 , 5000 ).map( ( p ) => ( {
      id: h.id( p && p.id , "par" ) , label: h.str( p && p.label ).replace( /[^A-Za-z0-9_-]/g , "" ).slice( 0 , 64 ) , notes: h.str( p && p.notes ).slice( 0 , 2000 ),
    } ) ).filter( ( p , i , all ) => all.findIndex( ( q ) => q.id === p.id ) === i );
    const bookings = h.arr( c.bookings ).slice( 0 , 20000 ).map( ( b ) => ( {
      id: h.id( b && b.id , "bk" ) , date: date( b && b.date ) , start: time( b && b.start , "09:00" ) ,
      minutes: Math.round( h.num( b && b.minutes , 0 , 0 , 1440 ) ) ,
      participant: h.str( b && b.participant ) , session: h.str( b && b.session ) ,
      visit: Math.round( h.num( b && b.visit , 0 , 0 , 1000 ) ) ,
      status: this.BOOKING_STATUSES.includes( b && b.status ) ? b.status : "planned" ,
      notes: h.str( b && b.notes ).slice( 0 , 2000 ),
    } ) ).filter( ( b , i , all ) => b.date && all.findIndex( ( x ) => x.id === b.id ) === i );
    const dayNotes = {};
    if ( c.day_notes && typeof c.day_notes === "object" ) {
      Object.keys( c.day_notes ).slice( 0 , 5000 ).forEach( ( d ) => {
        const text = h.str( c.day_notes[ d ] ).slice( 0 , 2000 );
        if ( date( d ) && text ) dayNotes[ d ] = text;
      } );
    }
    const a = c.autofill && typeof c.autofill === "object" ? c.autofill : {};
    const weekdays = h.arr( a.weekdays ).map( Number ).filter( ( d , i , all ) => Number.isInteger( d ) && d >= 1 && d <= 7 && all.indexOf( d ) === i ).sort();
    const slots = h.arr( a.slots ).map( ( t ) => time( t , "" ) ).filter( ( t , i , all ) => t && all.indexOf( t ) === i ).sort();
    return {
      timezone: zone,
      location: h.str( c.location ).slice( 0 , 500 ),
      participant_title: h.str( c.participant_title ).slice( 0 , 200 ),
      participant_note: h.str( c.participant_note ).slice( 0 , 4000 ),
      participants: participants,
      bookings: bookings,
      day_notes: dayNotes,
      autofill: {
        start_date: date( a.start_date ),
        weekdays: Array.isArray( a.weekdays ) ? weekdays : [ 1 , 2 , 3 , 4 , 5 ],
        slots: Array.isArray( a.slots ) ? slots : [ "09:00" , "13:00" ],
        min_gap_days: Math.round( h.num( a.min_gap_days , 1 , 0 , 365 ) ),
        per_day_max: Math.round( h.num( a.per_day_max , 0 , 0 , 100 ) ),
      },
    };
  },

  // A saved Figure builder grid.
  figure( name ) {
    return { id: this.uid( "fig" ) , name: name || "" , trial_types: [] , columns: 2 , one_trial: true , trim_lead_in: true , same_scale: true , notes: true , color_key: true , show_calc: true , show_jitter: true };
  },

  // A trial type's item filter: rows of { column, values }, each on its own
  // column. A document from before filters had rows carries one "filter".
  filters( tt ) {
    const rows = tt && Array.isArray( tt.filters ) ? tt.filters : tt && tt.filter ? [ tt.filter ] : [];
    const seen = [];
    return rows.filter( ( row ) => row && /^[a-z_][a-z0-9_]*$/.test( row.column ) && !seen.includes( row.column ) && seen.push( row.column ) ).map( ( row ) => ( {
      column: row.column ,
      values: ( Array.isArray( row.values ) ? row.values : [] ).map( String ).filter( ( v , i , all ) => all.indexOf( v ) === i ) ,
    } ) );
  },

  color( value , fallback ) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test( value ) ? value.toLowerCase() : fallback;
  },

  // Upgrades from older format_versions go here, one step at a time, so a
  // document saved by any version of this app opens in every later one.
  // (Documents from the old planner are a different format altogether --
  // static/js/legacy.js converts those.)
  migrate( doc ) {
    const version = Number( doc.format_version ) || this.FORMAT_VERSION;
    if ( version > this.FORMAT_VERSION ) {
      throw new Error( I18n.get( "errors.newer_format" ) );
    }
    let out = doc;
    // 1 -> 2: geometric became the default jitter, so a uniform phase becomes
    // geometric -- unless its window is narrower than one TR, where a
    // geometric could never vary. Exponential was always a deliberate choice.
    if ( version < 2 ) {
      out = JSON.parse( JSON.stringify( out ) );
      const tr = Number( out.scanner && out.scanner.tr ) || 2;
      ( Array.isArray( out.trial_types ) ? out.trial_types : [] ).forEach( ( tt ) => ( tt && Array.isArray( tt.phases ) ? tt.phases : [] ).forEach( ( phase ) => {
        const d = phase && phase.duration;
        if ( d && d.kind === "uniform" && Number( d.max ) - Number( d.min ) >= tr - 1e-9 ) d.kind = this.DEFAULT_JITTER;
      } ) );
      out.format_version = 2;
    }
    // 2 -> 3: jitter became a design setting. The commonest setting among the
    // phases becomes it and those phases inherit; any other keeps its own. So
    // every duration draws exactly as it did.
    if ( version < 3 ) {
      out = JSON.parse( JSON.stringify( out ) );
      this.adoptJitter( out );
      out.format_version = 3;
    }
    return out;
  },

  // Every jittered duration in a document that has not been normalised.
  durations( doc ) {
    const found = [];
    const list = ( value ) => ( Array.isArray( value ) ? value : [] );
    list( doc.trial_types ).forEach( ( tt ) => list( tt && tt.phases ).forEach( ( phase ) => { if ( phase && phase.duration ) found.push( phase.duration ); } ) );
    list( doc.runs ).forEach( ( run ) => [ run && run.lead_in , run && run.lead_out ].forEach( ( lead ) => { if ( lead && lead.jitter ) found.push( lead.jitter ); } ) );
    return found.filter( ( d ) => this.JITTER_MODES.includes( d.kind ) );
  },

  adoptJitter( doc ) {
    const p = ( d ) => ( d.p === undefined ? 0.5 : Number( d.p ) );
    const scale = ( d ) => ( d.scale === undefined ? 0.5 : Number( d.scale ) );
    const setting = ( d ) => d.kind + "|" + ( d.kind === "geometric" ? p( d ) : d.kind === "exponential" ? scale( d ) : "" );
    const tally = {};
    this.durations( doc ).forEach( ( d ) => { tally[ setting( d ) ] = ( tally[ setting( d ) ] || 0 ) + 1; } );
    const commonest = Object.keys( tally ).sort( ( a , b ) => tally[ b ] - tally[ a ] )[ 0 ];
    if ( !commonest ) return;
    const example = this.durations( doc ).find( ( d ) => setting( d ) === commonest );
    doc.jitter = { mode: example.kind , p: p( example ) , scale: scale( example ) , cap_trs: 0 };
    this.durations( doc ).forEach( ( d ) => { d.inherit = setting( d ) === commonest; } );
  },

  // A small, complete design to start from: one prompt list, two trial
  // types that differ only in their cue, one run, one session.
  example( name ) {
    const list = this.list( I18n.get( "example.list_name" ) );
    list.columns = [ this.column( "Text" , "text" ) , this.column( "Image" , "image" , [ "text" ] ) , this.column( "Category" , "text" , [ "text" , "image" ] ) ];
    I18n.get( "example.items" ).split( "|" ).forEach( ( entry ) => {
      const parts = entry.split( ":" );
      list.items.push( this.item( { text: parts[ 0 ] , image: "" , category: parts[ 1 ] || "" } ) );
    } );
    const say = this.trialType( I18n.get( "example.trial_say" ) );
    say.list = list.id;
    say.balance_by = "category";
    // Twelve words, twelve trials a run: each word once per run.
    say.no_repeat = "run";
    say.phases = [
      this.phase( I18n.get( "example.phase_fixation" ) , this.jittered( 2 , 6 ) , this.fixation() ),
      this.phase( I18n.get( "example.phase_cue" ) , this.duration( "fixed" , 1 ) , [ Object.assign( this.shapeLayer( "circle" ) , { color: "#4caf50" } ) ] ),
      this.phase( I18n.get( "example.phase_prompt" ) , this.duration( "fixed" , 3 ) , [ this.textLayer( "{text}" , 0.08 ) , Object.assign( this.imageLayer( "{image}" ) , { pos: [ 0 , -0.22 ] , height: 0.3 } ) ] ),
      this.phase( I18n.get( "example.phase_iti" ) , this.jittered( 2 , 8 ) , this.fixation() ),
    ];
    // The cue tells the two conditions apart, so that is what is modelled.
    say.phases[ 1 ].modelled = true;
    const read = JSON.parse( JSON.stringify( say ) );
    read.id = this.uid( "tt" );
    read.name = I18n.get( "example.trial_read" );
    read.color = "#e45756";
    read.phases[ 1 ].layers = [ Object.assign( this.shapeLayer( "square" ) , { color: "#e45756" } ) ];
    read.phases.forEach( ( phase ) => {
      phase.id = this.uid( "ph" );
      phase.layers.forEach( ( l ) => { l.id = this.uid( "l" ); } );
    } );
    const run = this.run( I18n.get( "example.run_name" ) );
    run.instructions.layers[ 0 ].text = I18n.get( "example.instructions" );
    run.blocks = [ Object.assign( this.block() , { mix: [ { trial_type: say.id , count: 6 } , { trial_type: read.id , count: 6 } ] } ) ];
    const session = this.session( I18n.get( "example.session_name" ) , run.id );
    session.steps = [
      Object.assign( this.step( "break" ) , { name: I18n.get( "example.step_setup" ) , minutes: 10 } ),
      Object.assign( this.step( "scan" ) , { name: I18n.get( "example.step_t1" ) , minutes: 6 } ),
      this.step( "run" , run.id ),
      this.step( "run" , run.id ),
    ];
    return this.normalise( {
      name: name || I18n.get( "example.name" ) ,
      budget: { hours_available: 20 , participants: 10 },
      scanner: { tr: 2 , trigger_key: "5" , dummy_volumes: 4 },
      lists: [ list ] , trial_types: [ say , read ] , runs: [ run ] , sessions: [ session ],
    } );
  },
};
