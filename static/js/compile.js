// Design -> run plan (format fmri-run-plan/1, or /2 with sound): every onset, every jittered
// duration, every prompt item, every layer resolved to exactly what is drawn.
//
// The browser player (stage.js) and the PsychoPy runner (runner/fmri_runner)
// both play only this, so neither needs to know what a trial type or a
// prompt list is -- and the run they play is the run you see here. The
// server checks the shape (app/models/plans.py) before writing it anywhere.
//
// Everything is drawn from one seeded generator, so a seed gives the same run
// every time, in the browser and in PsychoPy alike. A session compiles as one
// unit so "don't repeat items within a session" holds across its runs.
const Compile = {
  FORMAT: "fmri-run-plan/1",
  // A plan that plays sounds, so a runner too old to play them refuses it.
  FORMAT_SOUND: "fmri-run-plan/2",

  // mulberry32: small, fast, and the same sequence in every browser.
  rng( seed ) {
    let a = seed >>> 0;
    return function () {
      a = ( a + 0x6d2b79f5 ) >>> 0;
      let t = a;
      t = Math.imul( t ^ ( t >>> 15 ) , t | 1 );
      t ^= t + Math.imul( t ^ ( t >>> 7 ) , t | 61 );
      return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;
    };
  },

  newSeed() {
    const buffer = new Uint32Array( 1 );
    crypto.getRandomValues( buffer );
    return buffer[ 0 ] % 1000000000;
  },

  shuffle( list , rng ) {
    const out = list.slice();
    for ( let i = out.length - 1; i > 0; i -= 1 ) {
      const j = Math.floor( rng() * ( i + 1 ) );
      [ out[ i ] , out[ j ] ] = [ out[ j ] , out[ i ] ];
    }
    return out;
  },

  // A 32-bit seed for one stream of a draw, from the parts that name it
  // (FNV-1a, then a finaliser to spread the bits). Each stream has its own
  // generator, so a change that draws more from one -- a jitter, a block's
  // length, one visit -- never moves what another stream draws.
  mix( ...parts ) {
    const text = parts.map( String ).join( "\u0001" );
    let h = 2166136261;
    for ( let i = 0; i < text.length; i += 1 ) {
      h ^= text.charCodeAt( i );
      h = Math.imul( h , 16777619 ) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul( h , 0x85ebca6b ) >>> 0;
    h ^= h >>> 13;
    h = Math.imul( h , 0xc2b2ae35 ) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  },

  // The seed a participant's draw starts from: the design's own, or, when
  // each participant gets their own order, that seed and their label.
  masterSeed( doc , seed , participant ) {
    const base = Math.max( 0 , Math.round( Number( seed ) || 0 ) );
    return doc.schedule.per_participant && participant ? this.mix( base , "participant" , participant ) : base;
  },

  // A list with the entries pinned() keeps where they are and the rest put
  // in a new order: "shuffle" at random, "rotate" turned by occurrence (the
  // nth time this list is played, so successive visits cycle through every
  // starting point). Anything else keeps the list as it is.
  arrange( list , pinned , mode , rng , occurrence ) {
    if ( mode !== "shuffle" && mode !== "rotate" ) return list.slice();
    const slots = [];
    const free = [];
    list.forEach( ( entry , index ) => {
      if ( pinned( entry ) ) return;
      slots.push( index );
      free.push( entry );
    } );
    if ( free.length < 2 ) return list.slice();
    let moved = free;
    if ( mode === "shuffle" ) moved = this.shuffle( free , rng );
    else {
      const k = ( occurrence || 0 ) % free.length;
      moved = free.slice( k ).concat( free.slice( 0 , k ) );
    }
    const out = list.slice();
    slots.forEach( ( slot , j ) => { out[ slot ] = moved[ j ]; } );
    return out;
  },

  // A run's block repetitions in the order they play, each with the trial
  // types it shows. Every order is drawn before any item is, so a pilot of
  // the first N blocks is exactly how the whole run starts.
  trialSequence( run , rng , occurrence ) {
    const units = [];
    run.blocks.forEach( ( block ) => {
      for ( let r = 0; r < block.repeat; r += 1 ) units.push( block );
    } );
    return this.arrange( units , ( block ) => block.pinned , run.block_order , rng , occurrence )
      .map( ( block ) => ( { block: block , types: this.blockOrder( block , rng ) } ) );
  },

  // A session's steps as one visit plays them: repeats spelled out, and the
  // run steps put in the session's run order. Scans, breaks and pinned runs
  // stay where they are.
  visitSteps( doc , session , rng , occurrence ) {
    return this.arrange( Timing.playedSteps( session , doc ) , ( step ) => step.kind !== "run" || step.pinned , session.run_order , rng , occurrence );
  },

  // -- layers ---------------------------------------------------------------

  // "{column}" placeholders filled from the item. Unknown columns stay as
  // written, so a typo is visible on screen (validate.js flags it too).
  fill( template , item , list ) {
    return String( template ).replace( /\{([a-z_][a-z0-9_]*)\}/g , ( whole , key ) => {
      if ( !item || !list || !list.columns.some( ( c ) => c.key === key ) ) return whole;
      return item.values[ key ] == null ? "" : String( item.values[ key ] );
    } );
  },

  // A layer as drawn: placeholders filled, colours defaulted, pictures by
  // sha. Returns null for a layer that comes out empty (no text, no
  // picture), which is how optional content works, and for a sound, which is
  // not drawn (see resolveSounds).
  resolveLayer( doc , layer , item , list ) {
    if ( layer.kind === "sound" ) return null;
    const color = layer.color || doc.display.text_color;
    if ( layer.kind === "text" ) {
      const text = this.fill( layer.text , item , list );
      if ( text.trim() === "" ) return null;
      const out = { kind: "text" , text: text , pos: layer.pos.slice() , height: layer.height , color: color , wrap: layer.wrap };
      if ( layer.bold ) out.bold = true;
      return out;
    }
    if ( layer.kind === "image" ) {
      const media = this.fill( layer.media , item , list ).trim();
      const entry = media ? doc.media.find( ( m ) => m.id === media ) : null;
      if ( !entry || Schema.isSound( entry ) ) return null;
      if ( layer.fit ) {
        // Full sized: as large as fits on the screen, centred, its shape kept.
        // Written out as a plain height and width, so the players need not
        // know about it.
        const shape = entry.w / entry.h;
        const aspect = doc.display.aspect;
        const height = shape > aspect ? aspect / shape : 1;
        const r = ( x ) => Math.round( x * 10000 ) / 10000;
        return { kind: "image" , media: media , pos: [ 0 , 0 ] , height: r( height ) , width: r( height * shape ) };
      }
      return { kind: "image" , media: media , pos: layer.pos.slice() , height: layer.height };
    }
    const shape = { kind: "shape" , shape: layer.shape , pos: layer.pos.slice() , size: layer.size , color: color , fill: layer.fill , ori: layer.ori , line_width: layer.line_width };
    if ( layer.shape === "polygon" ) shape.sides = layer.sides;
    return shape;
  },

  // The design's fixation mark stands in for a "fixation" layer. It belongs to
  // no trial, so it takes no prompt item.
  resolveLayers( doc , layers , item , list ) {
    const flat = [].concat( ...layers.map( ( layer ) => ( layer.kind === "fixation" ? doc.fixation.layers.map( ( mark ) => [ mark , null , null ] ) : [ [ layer , item , list ] ] ) ) );
    return flat.map( ( [ layer , from , source ] ) => this.resolveLayer( doc , layer , from , source ) ).filter( Boolean );
  },

  // What a layer list plays, kept apart from what it draws so nothing that
  // draws has to know about sound. One with no file for this item is left out.
  resolveSounds( doc , layers , item , list ) {
    return layers.filter( ( layer ) => layer.kind === "sound" ).map( ( layer ) => {
      if ( layer.source === "tone" ) {
        return { kind: "tone" , frequency: layer.frequency , seconds: layer.seconds , volume: layer.volume , label: layer.frequency + " Hz" };
      }
      const media = this.fill( layer.media , item , list ).trim();
      const entry = media ? doc.media.find( ( m ) => m.id === media ) : null;
      return entry && Schema.isSound( entry ) ? { kind: "file" , media: media , volume: layer.volume , label: entry.name.slice( 0 , 200 ) } : null;
    } ).filter( Boolean ).slice( 0 , 8 );
  },

  // A segment with its layers drawn and, only if there are any, its sounds.
  present( segment , doc , layers , item , list ) {
    segment.layers = this.resolveLayers( doc , layers , item , list );
    const sounds = this.resolveSounds( doc , layers , item , list );
    if ( sounds.length ) segment.sounds = sounds;
    return segment;
  },

  // -- prompt items -----------------------------------------------------------

  // Whether a trial type draws only part of its list.
  filtered( tt ) {
    return tt.filters.some( ( row ) => row.column && row.values.length );
  },

  // The items of its list a trial type may draw: those every filter row lets
  // through (a row with no values picked lets everything through). skip: the
  // index of a row to leave out, to count what that row's values would add.
  itemsFor( tt , list , skip ) {
    if ( !list ) return [];
    const rows = tt.filters.filter( ( row , i ) => i !== skip && row.column && row.values.length );
    if ( !rows.length ) return list.items;
    return list.items.filter( ( item ) => rows.every( ( row ) => row.values.includes( item.values[ row.column ] == null ? "" : String( item.values[ row.column ] ) ) ) );
  },

  // What a phase listens for, and the key it expects from this item, if it
  // scores responses: the fixed key, or the one the item's value in the
  // chosen column stands for. An item whose value has no key is not scored,
  // and neither is one only listed among the keys it cannot press.
  response( phase , item ) {
    const out = { keys: phase.response.keys.slice() , ends_phase: phase.response.ends_phase };
    const want = phase.response.correct;
    const value = want.column && item ? String( item.values[ want.column ] == null ? "" : item.values[ want.column ] ) : "";
    const key = want.column ? want.map[ value ] || "" : want.key;
    if ( key && out.keys.includes( key ) ) out.correct = key;
    return out;
  },

  // The item's text and number columns, for the logs: { key: value }, empty
  // values left out.
  itemValues( item , list ) {
    const out = {};
    if ( !item || !list ) return out;
    list.columns.filter( ( c ) => !Schema.isMediaColumn( c ) ).slice( 0 , 32 ).forEach( ( c ) => {
      const value = item.values[ c.key ] == null ? "" : String( item.values[ c.key ] );
      if ( value !== "" ) out[ c.key ] = value.slice( 0 , 2000 );
    } );
    return out;
  },

  // Hands out items for each trial type's list, honouring filter, order,
  // balance_by and no_repeat. One Picker per draw: a run alone, or a whole
  // study of visits (see study). used remembers, per list, every item shown
  // and the scope it was shown under, so newRun and newSession forget only
  // what their scope allows. A "study" trial type keeps its own cycle: the
  // items it has shown since it last started over, which nothing else can
  // clear, so other trial types drawing the same items cannot cut a cycle
  // short. Within a visit it still avoids what others have shown, unless
  // that leaves nothing of its cycle. shown counts every item over
  // the draw, so run and session scopes prefer the least shown items and
  // spread across visits. seenBefore is the set of item ids this participant
  // was shown on earlier visits: preferred against, within whatever
  // balance_by picked, and repeated only when nothing else is left.
  picker( doc , rng , seenBefore ) {
    const used = {};        // list id -> Map item id -> scope it was shown under
    const cursor = {};      // cursor key (see cursorKey) -> next index, for sequential
    const balance = {};     // trial type id -> { value: times picked }
    const last = {};        // trial type id -> item id it showed last
    const cycles = {};      // "study" trial type id -> Set of item ids shown this cycle
    const shown = new Map(); // item id -> times shown in this draw
    const pools = new Map(); // trial type id -> its list and the items it may draw (fixed for one draw)
    const warnings = [];
    let seen = seenBefore || null;
    const scopeOf = ( tt ) => ( tt.no_repeat === "run" ? "run" : "session" );
    const cursorKey = ( tt , list ) => ( this.filtered( tt ) || tt.no_repeat === "study" ? tt.id : list.id );
    const forget = ( keep ) => Object.values( used ).forEach( ( memory ) => memory.forEach( ( scope , id ) => { if ( !keep( scope ) ) memory.delete( id ); } ) );
    return {
      warnings: warnings,
      shown: shown,
      // What this participant was really shown before: only the visit being
      // played should prefer against it, not the visits drawn ahead of it.
      setSeen( set ) {
        seen = set || null;
      },
      newRun() {
        forget( ( scope ) => scope !== "run" );
      },
      newSession() {
        forget( () => false );
        doc.trial_types.forEach( ( tt ) => {
          if ( tt.no_repeat === "study" ) return;
          delete balance[ tt.id ];
          const list = doc.lists.find( ( l ) => l.id === tt.list );
          if ( list ) delete cursor[ cursorKey( tt , list ) ];
        } );
      },
      pick( tt ) {
        if ( !pools.has( tt.id ) ) {
          const found = doc.lists.find( ( l ) => l.id === tt.list );
          pools.set( tt.id , { list: found , items: Compile.itemsFor( tt , found ) } );
        }
        const { list , items } = pools.get( tt.id );
        if ( items.length === 0 ) return { item: null , list: null };
        const memory = used[ list.id ] || ( used[ list.id ] = new Map() );
        const take = ( item ) => {
          shown.set( item.id , ( shown.get( item.id ) || 0 ) + 1 );
          last[ tt.id ] = item.id;
          return { item: item , list: list };
        };
        if ( tt.order === "sequential" ) {
          const key = cursorKey( tt , list );
          const index = ( cursor[ key ] || 0 ) % items.length;
          cursor[ key ] = index + 1;
          return take( items[ index ] );
        }
        let pool;
        let cycle = null;
        if ( tt.no_repeat === "study" ) {
          // A new cycle is the point, not a shortage, and it does not open
          // on the item the last one ended with.
          cycle = cycles[ tt.id ] || ( cycles[ tt.id ] = new Set() );
          let remaining = items.filter( ( item ) => !cycle.has( item.id ) );
          if ( remaining.length === 0 ) {
            cycle.clear();
            remaining = items.length > 1 ? items.filter( ( item ) => item.id !== last[ tt.id ] ) : items;
          }
          const fresh = remaining.filter( ( item ) => !memory.has( item.id ) );
          pool = fresh.length ? fresh : remaining;
        } else {
          pool = tt.no_repeat === "none" ? items : items.filter( ( item ) => !memory.has( item.id ) );
          if ( pool.length === 0 ) {
            // Only this trial type's items start over; others sharing the
            // list still avoid what they have shown.
            warnings.push( { kind: "reused" , list: list.name } );
            items.forEach( ( item ) => memory.delete( item.id ) );
            pool = items;
          }
        }
        if ( tt.balance_by && list.columns.some( ( c ) => c.key === tt.balance_by ) ) {
          const tally = balance[ tt.id ] || ( balance[ tt.id ] = {} );
          const groups = {};
          pool.forEach( ( item ) => {
            const value = item.values[ tt.balance_by ] || "";
            ( groups[ value ] || ( groups[ value ] = [] ) ).push( item );
          } );
          const value = Compile.balanceValue( tt , items , Object.keys( groups ) , tally , rng );
          tally[ value ] = ( tally[ value ] || 0 ) + 1;
          pool = groups[ value ];
        }
        if ( tt.no_repeat === "run" || tt.no_repeat === "session" ) {
          const fewest = Math.min( ...pool.map( ( candidate ) => shown.get( candidate.id ) || 0 ) );
          pool = pool.filter( ( candidate ) => ( shown.get( candidate.id ) || 0 ) === fewest );
        }
        if ( seen && tt.no_repeat !== "none" ) {
          const unseen = pool.filter( ( candidate ) => !seen.has( candidate.id ) );
          if ( unseen.length ) pool = unseen;
          else warnings.push( { kind: "seen_before" , list: list.name } );
        }
        const item = pool[ Math.floor( rng() * pool.length ) ];
        if ( cycle ) cycle.add( item.id );
        // Kept at the wider of the scopes that showed it, so a "run" trial
        // type cannot free an item a "session" one must still avoid.
        if ( memory.get( item.id ) !== "session" ) memory.set( item.id , scopeOf( tt ) );
        return take( item );
      },
    };
  },

  // The two values of a trial type's balance_by column, first as the list
  // has them, or null when it does not have exactly two.
  balancePair( tt , items ) {
    const values = Array.from( new Set( items.map( ( item ) => item.values[ tt.balance_by ] || "" ) ) );
    return values.length === 2 ? values : null;
  },

  // Which value of balance_by comes next. Evenly, the one picked least so
  // far, ties at random. With two values and a share other than 50%, the
  // first value's running count stays within a trial of that share, and
  // inside that margin the choice is random, so the sequence cannot be
  // learned the way a fixed pattern could.
  balanceValue( tt , items , available , tally , rng ) {
    const pair = tt.balance_pct === 50 || available.length < 2 ? null : this.balancePair( tt , items );
    if ( pair ) {
      const [ first , second ] = pair;
      const have = tally[ first ] || 0;
      const target = ( tt.balance_pct / 100 ) * ( have + ( tally[ second ] || 0 ) + 1 );
      if ( have + 1 <= Math.floor( target ) ) return first;
      if ( have >= Math.ceil( target ) ) return second;
      return rng() < target - Math.floor( target ) ? first : second;
    }
    const fewest = Math.min( ...available.map( ( v ) => tally[ v ] || 0 ) );
    const candidates = available.filter( ( v ) => ( tally[ v ] || 0 ) === fewest );
    return candidates[ Math.floor( rng() * candidates.length ) ];
  },

  itemLabel( item , list ) {
    if ( !item || !list ) return "";
    const column = list.columns.find( ( c ) => c.type === "text" && item.values[ c.key ] ) || null;
    return column ? String( item.values[ column.key ] ).slice( 0 , 200 ) : item.id;
  },

  // The trial types of one block repetition, in the order they are shown.
  blockOrder( block , rng ) {
    const expanded = [];
    block.mix.forEach( ( entry ) => {
      for ( let k = 0; k < entry.count; k += 1 ) expanded.push( entry.trial_type );
    } );
    if ( block.order === "shuffle" ) return this.shuffle( expanded , rng );
    if ( block.order === "alternate" ) {
      // Round-robin through the mix: A B A B ..., then whatever is left.
      const queues = block.mix.map( ( entry ) => Array( entry.count ).fill( entry.trial_type ) );
      const out = [];
      while ( queues.some( ( q ) => q.length ) ) queues.forEach( ( q ) => { if ( q.length ) out.push( q.shift() ); } );
      return out;
    }
    return expanded;
  },

  // -- plans ------------------------------------------------------------------

  header( doc , experiment , run , options ) {
    const scan = Timing.scan( doc , run.tr === undefined ? null : run );
    // Which pulse t0 is comes down to how many a player waits for, so both
    // players follow Run clock starts at without knowing it exists.
    const t0 = doc.scanner.t0;
    const pulses = t0 === "first_pulse" ? 0 : t0 === "after_dummies" ? scan.dummy + 1 : scan.dummy;
    const header = {
      format: this.FORMAT,
      experiment: { id: experiment.id || "" , name: doc.name.slice( 0 , 200 ) },
      run: { id: run.id , name: ( run.name || "" ).slice( 0 , 200 ) , label: options.label },
      participant: ( options.participant || "" ).slice( 0 , 64 ),
      seed: options.seed,
      created: new Date().toISOString().slice( 0 , 19 ) + "Z",
      scanner: { tr: scan.tr , trigger_key: doc.scanner.trigger_key , dummy_volumes: pulses , wait: options.scanner !== "none" },
      display: { background: doc.display.background , text_color: doc.display.text_color , font: doc.display.font },
      keys: { quit: doc.keys.quit.length ? doc.keys.quit : [ "escape" ] , advance: doc.keys.advance.length ? doc.keys.advance : [ "space" ] },
    };
    // Which saved version of the design this came from, for the run record.
    if ( options.revision > 0 ) header.revision = options.revision;
    if ( t0 !== "last_dummy" ) header.scanner.t0 = t0;
    return header;
  },

  finish( doc , plan , segments ) {
    const last = segments.filter( ( s ) => s.kind !== "instructions" ).pop();
    const total = last ? this.round( last.onset + last.duration ) : 0;
    const media = {};
    segments.forEach( ( segment ) => segment.layers.forEach( ( layer ) => {
      if ( layer.kind !== "image" ) return;
      const entry = doc.media.find( ( m ) => m.id === layer.media );
      media[ layer.media ] = { ext: entry.ext , w: entry.w , h: entry.h };
    } ) );
    segments.forEach( ( segment ) => ( segment.sounds || [] ).forEach( ( sound ) => {
      plan.format = this.FORMAT_SOUND;
      if ( sound.kind === "file" ) media[ sound.media ] = { ext: "wav" , seconds: doc.media.find( ( m ) => m.id === sound.media ).seconds };
    } ) );
    return Object.assign( plan , {
      segments: segments,
      total_seconds: total,
      // The pulse t0 lands on after the dummies is also the first real volume.
      volumes: plan.scanner.dummy_volumes + Math.ceil( total / plan.scanner.tr - 1e-9 ) - ( plan.scanner.t0 === "after_dummies" ? 1 : 0 ),
      media: media,
    } );
  },

  round( x ) {
    return Timing.round4( x );
  },

  // One run. picker carries no_repeat across the runs of a draw. streams is
  // { order, time }: block and trial order from one generator, jitter and
  // leads from the other, so a timing edit never reorders trials.
  run( doc , experiment , run , options , picker , streams ) {
    const rng = streams.time;
    const tr = Timing.scan( doc , run ).tr;
    const segments = [];
    // Which trial type and phase (by id) each segment came from, for the HRF
    // graphs (static/js/efficiency.js); browser-only, like warnings.
    const trace = [];
    let t = 0;
    const push = ( segment , from ) => {
      segment.onset = this.round( t );
      segment.duration = this.round( segment.duration );
      segments.push( segment );
      trace[ segments.length - 1 ] = from || null;
      t += segment.duration;
    };
    if ( run.instructions.enabled && options.instructions !== false ) {
      const screen = this.present( { onset: 0 , duration: 0 , kind: "instructions" , label: I18n.get( "compile.instructions" ) } , doc , run.instructions.layers , null , null );
      if ( screen.layers.length || screen.sounds ) segments.push( screen );
    }
    const leadIn = Timing.leadDraw( run.lead_in , tr , rng );
    if ( leadIn > 0 ) push( this.present( { kind: "lead_in" , label: I18n.get( "compile.lead_in" ) , duration: leadIn } , doc , run.lead_in.layers ) );

    const allRepeats = this.trialSequence( run , streams.order , options.occurrence );
    // A pilot plays the first N block repetitions. Drawing is sequential, so
    // those trials are the same ones the whole run would have started with.
    const repeats = options.blocks > 0 ? allRepeats.slice( 0 , options.blocks ) : allRepeats;
    let trialIndex = 0;
    repeats.forEach( ( { block , types } , index ) => {
      types.forEach( ( typeId ) => {
        const tt = doc.trial_types.find( ( x ) => x.id === typeId );
        if ( !tt ) return;
        const picked = picker.pick( tt );
        const label = this.itemLabel( picked.item , picked.list );
        tt.phases.forEach( ( phase ) => {
          const segment = this.present( {
            kind: "phase" , label: phase.name || "" , duration: Timing.sample( phase.duration , tr , rng ),
            trial: trialIndex , block: index , trial_type: tt.name || "" , phase: phase.name || "" ,
          } , doc , phase.layers , picked.item , picked.list );
          if ( picked.item ) {
            segment.item = picked.item.id;
            segment.item_label = label;
            segment.item_values = this.itemValues( picked.item , picked.list );
          }
          if ( phase.response.keys.length ) segment.response = this.response( phase , picked.item );
          push( segment , { trial_type: tt.id , phase: phase.id } );
        } );
        trialIndex += 1;
      } );
      if ( index < repeats.length - 1 && block.rest_after.seconds > 0 ) {
        push( this.present( { kind: "rest" , block: index , label: block.name || I18n.get( "compile.rest" ) , duration: block.rest_after.seconds } , doc , block.rest_after.layers ) );
      }
    } );
    const leadOut = Timing.leadDraw( run.lead_out , tr , rng );
    if ( leadOut > 0 ) push( this.present( { kind: "lead_out" , label: I18n.get( "compile.lead_out" ) , duration: leadOut } , doc , run.lead_out.layers ) );
    const plan = this.finish( doc , this.header( doc , experiment , run , options ) , segments );
    plan.trace = segments.map( ( segment , index ) => trace[ index ] || null );
    if ( repeats.length < allRepeats.length ) plan.pilot_blocks = repeats.length;
    return plan;
  },

  label( text ) {
    return String( text ).replace( /[^A-Za-z0-9_.-]+/g , "-" ).replace( /^-+|-+$/g , "" ).slice( 0 , 64 ) || "run";
  },

  // The three generators of a draw that is not part of a study: a run alone.
  streams( seed ) {
    return { order: this.rng( this.mix( seed , "order" ) ) , time: this.rng( this.mix( seed , "time" ) ) , items: this.rng( this.mix( seed , "items" ) ) };
  },

  // A run on its own: [plan].
  runPlans( doc , experiment , runId , options ) {
    const run = doc.runs.find( ( r ) => r.id === runId );
    const streams = this.streams( this.masterSeed( doc , options.seed , options.participant ) );
    const picker = this.picker( doc , streams.items , options.seen );
    const index = doc.runs.indexOf( run ) + 1;
    const plan = this.run( doc , experiment , run , Object.assign( {} , options , { label: "run-" + String( index ).padStart( 2 , "0" ) } ) , picker , streams );
    plan.warnings = picker.warnings;
    return [ plan ];
  },

  // -- the study ----------------------------------------------------------------

  // The sessions a participant visits, in order: one entry per visit, the
  // nth being visit n (the ses- label). The design's own sequence is the
  // Order screen's list (doc.order) when it has one, otherwise every session
  // repeated count times; a participant's calendar bookings, matched by
  // label, put their own session at the visit each was booked as.
  visitSequence( doc , participant ) {
    const byId = new Map( doc.sessions.map( ( s ) => [ s.id , s ] ) );
    const ordered = ( doc.order || [] ).map( ( id ) => byId.get( id ) ).filter( Boolean );
    const design = ordered.length ? ordered : [].concat( ...doc.sessions.map( ( s ) => Array( s.count ).fill( s ) ) );
    const person = participant ? doc.calendar.participants.find( ( p ) => p.label === participant || p.id === participant ) : null;
    if ( !person ) return design;
    const own = doc.calendar.bookings
      .filter( ( b ) => b.participant === person.id && b.status !== "cancelled" )
      .sort( ( x , y ) => ( x.date + x.start ).localeCompare( y.date + y.start ) );
    const out = design.slice();
    own.forEach( ( booking , index ) => {
      const session = doc.sessions.find( ( s ) => s.id === booking.session );
      const visit = booking.visit > 0 ? booking.visit : index + 1;
      if ( session && visit <= 10000 ) out[ visit - 1 ] = session;
    } );
    return out;
  },

  // A participant's whole study, drawn from one seed: [{ visit, session,
  // occurrence, plans }]. Items come from one generator and one picker that
  // run through every visit in order, so "not within a session" spreads
  // items over visits and "whole study" cycles a trial type's items evenly.
  // Orders and timing have a generator per visit and run, so editing one
  // visit leaves the others' orders and timing as they were.
  //   options.visit    draw up to this visit and return only it (with
  //                    options.session, that session plays at this visit)
  //   options.seen     items this participant was really shown: the visit
  //                    returned prefers against them, as the dialog does
  study( doc , experiment , options ) {
    const master = this.masterSeed( doc , options.seed , options.participant );
    const picker = this.picker( doc , this.rng( this.mix( master , "items" ) ) , null );
    const sequence = this.visitSequence( doc , options.participant );
    const only = options.visit > 0 ? options.visit : 0;
    if ( only && options.session ) sequence[ only - 1 ] = options.session;
    const last = only || sequence.length;
    const sessionTimes = {};
    const runTimes = {};
    const out = [];
    for ( let visit = 1; visit <= last; visit += 1 ) {
      const session = sequence[ visit - 1 ];
      if ( !session ) continue;
      const occurrence = sessionTimes[ session.id ] || 0;
      sessionTimes[ session.id ] = occurrence + 1;
      const full = !only || visit === only;
      if ( full && only ) picker.setSeen( options.seen );
      const plans = this.visitPlans( doc , experiment , session , visit , occurrence , master , picker , runTimes , full ? options : null );
      if ( full ) out.push( { visit: visit , session: session , occurrence: occurrence , plans: plans } );
    }
    return out;
  },

  // The runs each visit of a participant's study plays, in the order that
  // visit plays them: [{ visit, session, runs[] }]. The run order is drawn
  // exactly as study() draws it, without drawing any trials, so the nth run
  // here is the one labelled ses-<visit>_run-<n>.
  visitRuns( doc , options ) {
    const master = this.masterSeed( doc , options.seed , options.participant );
    const times = {};
    return this.visitSequence( doc , options.participant ).map( ( session , index ) => {
      if ( !session ) return null;
      const visit = index + 1;
      const occurrence = times[ session.id ] || 0;
      times[ session.id ] = occurrence + 1;
      const steps = this.visitSteps( doc , session , this.rng( this.mix( master , "visit" , visit , "runs" ) ) , occurrence );
      const runs = steps.filter( ( st ) => st.kind === "run" ).map( ( st ) => doc.runs.find( ( r ) => r.id === st.run ) ).filter( Boolean );
      return { visit: visit , session: session , runs: runs };
    } ).filter( Boolean );
  },

  // One visit of a study. With options null only the items are drawn (no
  // plans), which is all an earlier visit has to do for the ones after it.
  visitPlans( doc , experiment , session , visit , occurrence , master , picker , runTimes , options ) {
    picker.newSession();
    const steps = this.visitSteps( doc , session , this.rng( this.mix( master , "visit" , visit , "runs" ) ) , occurrence );
    const sessionNumber = String( visit ).padStart( 2 , "0" );
    const before = picker.warnings.length;
    const plans = [];
    let runIndex = 0;
    // Drawing only the items needs no timing, which is most of the work.
    const entries = options ? Timing.items( doc , session , steps ) : steps.filter( ( step ) => step.kind === "run" ).map( ( step ) => ( { kind: "run" , run: doc.runs.find( ( r ) => r.id === step.run ) || null } ) );
    entries.forEach( ( entry ) => {
      // A break belongs to the run before it: both players show it on the
      // screen between that run and the next.
      if ( entry.kind === "break" && plans.length ) {
        const previous = plans[ plans.length - 1 ];
        previous.break_after = this.round( ( previous.break_after || 0 ) + entry.seconds.mean );
      }
      const run = entry.kind === "run" ? entry.run : null;
      if ( !run ) return;
      picker.newRun();
      const times = runTimes[ run.id ] || 0;
      runTimes[ run.id ] = times + 1;
      const streams = {
        order: this.rng( this.mix( master , "visit" , visit , "run" , runIndex , "order" ) ),
        time: this.rng( this.mix( master , "visit" , visit , "run" , runIndex , "time" ) ),
      };
      runIndex += 1;
      if ( !options ) {
        this.trialSequence( run , streams.order , times ).forEach( ( unit ) => unit.types.forEach( ( typeId ) => {
          const tt = doc.trial_types.find( ( x ) => x.id === typeId );
          if ( tt ) picker.pick( tt );
        } ) );
        return;
      }
      const label = "ses-" + sessionNumber + "_run-" + String( plans.length + 1 ).padStart( 2 , "0" );
      const plan = this.run( doc , experiment , run , Object.assign( {} , options , { label: label , occurrence: times } ) , picker , streams );
      plan.session = { id: session.id , name: ( session.name || "" ).slice( 0 , 200 ) };
      plan.visit = visit;
      plans.push( plan );
    } );
    if ( !options ) return [];
    // A break after the last run has no next run to wait for.
    if ( plans.length ) delete plans[ plans.length - 1 ].break_after;
    const warnings = picker.warnings.slice( before );
    plans.forEach( ( plan ) => { plan.warnings = warnings; } );
    return plans;
  },

  // Every run step of a session, in order, drawn together: [plan, ...]. It
  // is one visit of the study: options.visit, else the first visit the
  // session has in the sequence (after them all if it has none), drawn
  // after every visit before it.
  sessionPlans( doc , experiment , sessionId , options ) {
    const session = doc.sessions.find( ( s ) => s.id === sessionId );
    if ( !session ) return [];
    const sequence = this.visitSequence( doc , options.participant );
    let visit = options.visit > 0 ? Math.round( options.visit ) : sequence.indexOf( session ) + 1;
    if ( visit <= 0 ) visit = sequence.length + 1;
    const drawn = this.study( doc , experiment , Object.assign( {} , options , { visit: visit , session: session } ) );
    return drawn.length ? drawn[ 0 ].plans : [];
  },

  // One trial of one trial type, with a chosen item (or a random one): a
  // short plan with no scanner wait, for seeing how a trial looks.
  trialPlans( doc , experiment , trialTypeId , itemId , options ) {
    const tt = doc.trial_types.find( ( x ) => x.id === trialTypeId );
    const rng = this.rng( options.seed );
    const list = doc.lists.find( ( l ) => l.id === tt.list ) || null;
    const items = this.itemsFor( tt , list );
    let item = items.find( ( i ) => i.id === itemId ) || null;
    if ( !item && items.length ) item = items[ Math.floor( rng() * items.length ) ];
    const pseudoRun = { id: tt.id , name: tt.name };
    const segments = [];
    let t = 0;
    tt.phases.forEach( ( phase ) => {
      const segment = {
        onset: this.round( t ) , duration: Timing.sample( phase.duration , doc.scanner.tr , rng ),
        kind: "phase" , label: phase.name || "" , trial: 0 , trial_type: tt.name || "" , phase: phase.name || "",
        layers: this.resolveLayers( doc , phase.layers , item , list ),
      };
      if ( item ) {
        segment.item = item.id;
        segment.item_label = this.itemLabel( item , list );
        segment.item_values = this.itemValues( item , list );
      }
      if ( phase.response.keys.length ) segment.response = this.response( phase , item );
      segments.push( segment );
      t += segment.duration;
    } );
    const header = this.header( doc , experiment , pseudoRun , Object.assign( {} , options , { label: "trial-" + this.label( tt.name ) , scanner: "none" } ) );
    return [ this.finish( doc , header , segments ) ];
  },

  // -- the locked order -------------------------------------------------------

  // Everything a design plays, one entry per thing played on its own: each
  // visit of the participant's study, then each run alone. A run alone and
  // the same run in a visit draw differently, so both are listed.
  lockedGroups( doc , experiment , options ) {
    const named = ( thing , key ) => thing.name || I18n.get( key );
    return [].concat(
      this.study( doc , experiment , options ).map( ( v ) => ( { id: "visit-" + v.visit , kind: "visit" , visit: v.visit , session: v.session.id , name: named( v.session , "sessions.unnamed" ) , plans: v.plans } ) ),
      doc.runs.map( ( r ) => ( { id: r.id , kind: "run" , name: named( r , "runs.unnamed" ) , plans: this.runPlans( doc , experiment , r.id , options ) } ) ),
    ).filter( ( group ) => group.plans.length );
  },

  // One row per trial, numbered from 1 as a person would count them.
  schedule( plans ) {
    const rows = [];
    plans.forEach( ( plan ) => {
      const trials = new Map();
      plan.segments.filter( ( s ) => s.kind === "phase" ).forEach( ( segment ) => {
        if ( !trials.has( segment.trial ) ) {
          trials.set( segment.trial , {
            run: plan.run.label , trial: segment.trial + 1 , block: segment.block == null ? "" : segment.block + 1,
            trial_type: segment.trial_type , item: segment.item_label || "" , onset: segment.onset , phases: [],
          } );
        }
        trials.get( segment.trial ).phases.push( { name: segment.phase , duration: segment.duration } );
      } );
      rows.push( ...trials.values() );
    } );
    return rows;
  },

  // Every segment of every plan as CSV, for a spreadsheet or an analysis
  // script. Onsets are seconds from t0.
  scheduleCsv( groups ) {
    const cell = ( value ) => {
      let text = value == null ? "" : String( value );
      // A spreadsheet runs a cell that starts like a formula.
      if ( /^[=+\-@]/.test( text ) && typeof value !== "number" ) text = "'" + text;
      return /[",\r\n]/.test( text ) ? '"' + text.replace( /"/g , '""' ) + '"' : text;
    };
    const lines = [ [ "played_as" , "run" , "kind" , "trial" , "block" , "trial_type" , "phase" , "item" , "onset" , "duration" , "participant" , "visit" , "item_id" ].join( "," ) ];
    groups.forEach( ( group ) => group.plans.forEach( ( plan ) => plan.segments.filter( ( s ) => s.kind !== "instructions" ).forEach( ( s ) => {
      lines.push( [ group.name , plan.run.label , s.kind , s.trial == null ? "" : s.trial + 1 , s.block == null ? "" : s.block + 1 , s.trial_type , s.phase , s.item_label , s.onset , s.duration , plan.participant || "" , plan.visit || "" , s.item || "" ].map( cell ).join( "," ) );
    } ) ) );
    return lines.join( "\r\n" ) + "\r\n";
  },

  // Volumes the scanner acquires for a plan, as the Runs screen counts them.
  // A plan's own volumes are the pulses a player can expect, so under
  // first_pulse they leave out the dummies, which still happen.
  acquired( doc , plan ) {
    if ( plan.scanner.t0 !== "first_pulse" ) return plan.volumes;
    return plan.volumes + Timing.scan( doc , doc.runs.find( ( r ) => r.id === plan.run.id ) ).dummy;
  },

  // What the server accepts: the plan without browser-only extras.
  forServer( plans ) {
    return plans.map( ( plan ) => {
      const copy = Object.assign( {} , plan );
      delete copy.warnings;
      delete copy.trace;
      return copy;
    } );
  },
};
