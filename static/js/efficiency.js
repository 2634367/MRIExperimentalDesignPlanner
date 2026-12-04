// What the HRF does to a design: how a trial's modelled phases overlap once
// convolved, and how well a whole run lets each one be estimated. Every
// phase marked "modelled" is one regressor, named after its trial type and
// itself, so each trial type is its own condition.
//
// A run is measured on a real draw of it (Compile, with a fixed seed), so
// the jitter, the trial order and the rests are exactly what would be
// played. The design matrix is sampled at the TR from the trigger on, with
// an intercept and linear and quadratic drift alongside the regressors.
// Efficiency is 1 / (c' (X'X)^-1 c): bigger is better, and only comparable
// between designs with the same HRF and TR.
const Efficiency = {
  MAX_VOLUMES: 4000,
  MAX_LSA: 64,
  MAX_PEAK_TRIALS: 25,
  PLOT_POINTS: 6000,

  // The modelled phases of the document, in trial-type order.
  regressors( doc ) {
    const out = [];
    doc.trial_types.forEach( ( tt ) => tt.phases.forEach( ( phase ) => {
      if ( !phase.modelled ) return;
      out.push( {
        key: tt.id + ":" + phase.id , trial_type: tt , phase: phase ,
        label: ( tt.name || I18n.get( "trials.unnamed" ) ) + " · " + ( phase.name || I18n.get( "trials.unnamed_phase" ) ),
      } );
    } ) );
    return out;
  },

  // -- one trial ------------------------------------------------------------

  // A trial type laid out back to back repeats times at its mean phase
  // durations, and the predicted response to each modelled phase.
  trial( doc , tt , repeats ) {
    const p = doc.hrf;
    const n = repeats || 2;
    const spans = tt.phases.map( ( phase ) => Timing.span( phase.duration , doc.scanner.tr ).mean );
    const starts = [];
    let period = 0;
    spans.forEach( ( s ) => { starts.push( period ); period += s; } );
    const dt = 0.1;
    const end = period * n + p.span;
    const t = [];
    for ( let x = 0; x <= end + 1e-9; x += dt ) t.push( Math.round( x * 10 ) / 10 );
    const traces = [];
    tt.phases.forEach( ( phase , index ) => {
      if ( !phase.modelled ) return;
      const onset = starts[ index ];
      const dur = spans[ index ];
      const values = t.map( ( x ) => {
        let v = 0;
        for ( let r = 0; r < n; r += 1 ) v += Hrf.boxcar( x , onset + r * period , dur , p );
        return v;
      } );
      // The isolated response peaks this long after its onset.
      let peakAt = 0;
      let peak = 0;
      for ( let x = 0; x <= p.span; x += 0.1 ) {
        const v = Hrf.boxcar( x , 0 , dur , p );
        if ( v > peak ) { peak = v; peakAt = x; }
      }
      traces.push( {
        phase: phase , label: phase.name || I18n.get( "trials.unnamed_phase" ) , onset: onset , duration: dur ,
        values: values , peak: Hrf.peak( dur , p ) , peakTime: onset + peakAt ,
        windows: Array.from( { length: n } , ( _ , r ) => [ onset + r * period , onset + r * period + dur ] ),
        // What is left of this trial's response when the same phase comes
        // round again in the next trial.
        carryover: period > 0 ? Hrf.residualAt( dur , period , p ) : 0,
      } );
    } );
    // Each trace's own response under the next modelled phase's peak.
    traces.forEach( ( trace , i ) => {
      const next = traces[ i + 1 ];
      trace.bleed = next ? Hrf.residualAt( trace.duration , next.peakTime - trace.onset , p ) : null;
      trace.gap = next ? next.peakTime - trace.peakTime : null;
    } );
    const gaps = traces.map( ( x ) => x.gap ).filter( ( x ) => x != null );
    const bleeds = traces.map( ( x ) => x.bleed ).filter( ( x ) => x != null );
    this.overlap( traces , period , p );
    return {
      t: t , period: period , repeats: n , starts: starts , spans: spans , traces: traces ,
      closestGap: gaps.length ? Math.min( ...gaps ) : null,
      worstBleed: bleeds.length ? Math.max( ...bleeds ) : null,
      worstCarryover: traces.length ? Math.max( ...traces.map( ( x ) => x.carryover ) ) : null,
      worstFromEarlier: traces.length ? Math.max( ...traces.map( ( x ) => x.fromEarlier.fraction ) ) : null,
      worstIntoNext: traces.length ? Math.max( ...traces.map( ( x ) => x.intoNext.fraction ) ) : null,
    };
  },

  // When the first modelled phase starts in a trial (0 with none): the
  // lead-in (fixation, a cue that is not modelled) a figure may trim off.
  leadIn( result ) {
    return result.traces.length ? Math.min( ...result.traces.map( ( x ) => x.onset ) ) : 0;
  },

  // The "One trial" view of a trial's response chart: trial 1 and the start
  // of the next, so its responses peak in view, out to where trial 1's last
  // response window ends. [ x0 , x1 ] in the chart's own seconds.
  oneTrialWindow( result , p ) {
    const settled = Math.max( 0 , ...result.traces.map( ( x ) => Math.max( 0 , ...x.windows.map( ( w ) => w[ 1 ] ) ) ) );
    return [ 0 , Math.min( result.t[ result.t.length - 1 ] , Math.max( result.period + p.peak_delay , settled + 1 ) ) ];
  },

  // Where trial 1's last response has faded (its window's end, as the
  // overlap numbers count it): how far a chart of that trial alone reaches.
  singleTrialEnd( result ) {
    return Math.max( 0 , ...result.traces.map( ( x ) => x.window.end ) );
  },

  // How long each modelled phase's response shares the scanner with others.
  // The trial sits among copies of itself, one period apart, as many before
  // and after as any response can reach, so its neighbours are on both sides. A phase's window runs
  // from its onset until its response stays within OVERLAP_LEVEL of its own
  // peak; another response is present while it is above that share of its
  // own peak (by magnitude, so the undershoot counts). A moment counts as
  // shared only while this phase's own response is present too, so the
  // seconds match the overlap the trial figure shades. Per trace it sets:
  //   window       { start, end, seconds }
  //   fromEarlier  { fraction, seconds }: any response that started earlier,
  //                this trial's earlier phases or any of the trial before
  //   intoNext     { fraction, seconds }: any response of a later trial
  //   present      { seconds, from }: how long this phase's own response is
  //                above OVERLAP_LEVEL inside its window, and how many seconds
  //                after onset it first gets there (the window's fractions
  //                count the rise before that too)
  //   shared[j]    fraction of the window modelled phase j (another instance
  //                of it, from any of the three trials) is present
  OVERLAP_LEVEL: 0.1,
  OVERLAP_DT: 0.05,
  overlap( traces , period , p ) {
    const dt = this.OVERLAP_DT;
    const instances = this.neighbours( traces , period , p );
    const present = ( e , x ) => this.present( e , x , p );
    traces.forEach( ( trace , i ) => {
      const start = trace.onset;
      const end = start + this.reach( trace , p );
      const steps = Math.max( 1 , Math.round( ( end - start ) / dt ) );
      const others = instances.filter( ( e ) => !( e.j === i && e.r === 0 ) );
      const earlier = others.filter( ( e ) => e.r < 0 || ( e.r === 0 && e.onset < start ) || ( e.r === 0 && e.onset === start && e.j < i ) );
      const next = others.filter( ( e ) => e.r > 0 );
      let early = 0;
      let late = 0;
      let up = 0;
      let rise = null;
      const shared = traces.map( () => 0 );
      const self = { onset: start , duration: trace.duration };
      for ( let k = 0; k < steps; k += 1 ) {
        const x = start + ( k + 0.5 ) * dt;
        if ( !present( self , x ) ) continue;
        up += 1;
        if ( rise === null ) rise = k * dt;
        if ( earlier.some( ( e ) => present( e , x ) ) ) early += 1;
        if ( next.some( ( e ) => present( e , x ) ) ) late += 1;
        traces.forEach( ( _ , j ) => {
          if ( others.some( ( e ) => e.j === j && present( e , x ) ) ) shared[ j ] += 1;
        } );
      }
      const seconds = steps * dt;
      trace.window = { start: start , end: start + seconds , seconds: seconds };
      trace.fromEarlier = { fraction: early / steps , seconds: early * dt };
      trace.intoNext = { fraction: late / steps , seconds: late * dt };
      trace.present = { seconds: up * dt , from: rise === null ? 0 : rise };
      trace.shared = shared.map( ( count ) => count / steps );
    } );
  },

  MAX_NEIGHBOURS: 20,

  // How long after its onset a modelled phase's response lasts: until it
  // stays within OVERLAP_LEVEL of its own peak, and never shorter than the phase.
  reach( trace , p ) {
    return Math.max( trace.duration , Hrf.decayTime( trace.duration , this.OVERLAP_LEVEL , p ) );
  },

  // Every instance of each modelled phase in this trial (r = 0) and in as
  // many trials before and after as a response can reach across.
  neighbours( traces , period , p ) {
    const k = this.neighbourCount( traces , period , p );
    return this.instances( traces , period , -k , k );
  },

  // How many trials before and after one a response can reach across.
  neighbourCount( traces , period , p ) {
    const longest = traces.reduce( ( m , x ) => Math.max( m , x.onset + this.reach( x , p ) ) , 0 );
    return period > 0 ? Math.min( this.MAX_NEIGHBOURS , Math.ceil( longest / period ) ) : 0;
  },

  // Every modelled phase of trials from to to (r, 0 = trial 1), one period apart.
  instances( traces , period , from , to ) {
    const out = [];
    for ( let r = from; r <= to; r += 1 ) traces.forEach( ( trace , j ) => {
      out.push( { j: j , r: r , onset: trace.onset + r * period , duration: trace.duration } );
    } );
    return out;
  },

  // Whether an instance's response is above OVERLAP_LEVEL of its peak at x.
  present( e , x , p ) {
    return x > e.onset && Hrf.residualAt( e.duration , x - e.onset , p ) > this.OVERLAP_LEVEL;
  },

  // What the trial figure draws under its timeline, from 0 to view seconds:
  // every instance's response as a signed share of its own peak, and for
  // each of this trial's modelled phases the part of its curve shared with an
  // earlier response and with a later trial's (zero where none is present,
  // else the smaller of the two magnitudes, signed like the curve).
  //   { t[], curves[{ j, r, values[] }], fills[{ j, earlier[], next[] }] }
  trialCurves( result , p , view , dt ) {
    const step = dt || 0.05;
    const traces = result.traces;
    const instances = this.neighbours( traces , result.period , p );
    const t = [];
    for ( let x = 0; x <= view + 1e-9; x += step ) t.push( Math.round( x * 1000 ) / 1000 );
    const share = ( e , x ) => x > e.onset ? Hrf.boxcar( x , e.onset , e.duration , p ) / Hrf.peak( e.duration , p ) : 0;
    const curves = instances.map( ( e ) => {
      const values = t.map( ( x ) => share( e , x ) );
      return { j: e.j , r: e.r , onset: e.onset , values: values };
    } ).filter( ( c ) => c.values.some( ( v ) => Math.abs( v ) > 1e-4 ) );
    const fills = traces.map( ( trace , i ) => {
      const self = instances.find( ( e ) => e.j === i && e.r === 0 );
      return Object.assign( { j: i } , this.shading( instances , self , p , t ) );
    } );
    return { t: t , curves: curves , fills: fills };
  },

  // The part of one instance's response shared with responses that started
  // before it (earlier[]) and with those of later trials (next[]), at each
  // time in t, as a signed share of its own peak: zero where this response or
  // every other in the group is below OVERLAP_LEVEL, else the smaller of the
  // two magnitudes, signed like this response. The same test as overlap().
  shading( instances , self , p , t ) {
    const start = self.onset;
    const end = start + this.reach( self , p );
    const share = ( e , x ) => x > e.onset ? Hrf.boxcar( x , e.onset , e.duration , p ) / Hrf.peak( e.duration , p ) : 0;
    const others = instances.filter( ( e ) => e !== self );
    const earlier = others.filter( ( e ) => e.r < self.r || ( e.r === self.r && ( e.onset < start || ( e.onset === start && e.j < self.j ) ) ) );
    const next = others.filter( ( e ) => e.r > self.r );
    const part = ( group , x ) => {
      if ( x < start || x > end || !this.present( self , x , p ) ) return 0;
      let best = 0;
      group.forEach( ( e ) => { if ( this.present( e , x , p ) ) best = Math.max( best , Math.abs( share( e , x ) ) ); } );
      const v = share( self , x );
      return Math.sign( v ) * Math.min( Math.abs( v ) , best );
    };
    return { earlier: t.map( ( x ) => part( earlier , x ) ) , next: t.map( ( x ) => part( next , x ) ) };
  },

  // Shading for the Predicted Response chart: every instance it draws (trial
  // r = 0 .. repeats - 1), compared with every other instance a response can
  // reach, the trials before trial 1 and after the last drawn included, as
  // the overlap numbers count them. On result.t and in the chart's units (the
  // response itself, not a share of its peak).
  //   [{ j, r, earlier[], next[] }]
  responseFills( result , p ) {
    const k = this.neighbourCount( result.traces , result.period , p );
    const instances = this.instances( result.traces , result.period , -k , result.repeats - 1 + k );
    return instances.filter( ( e ) => e.r >= 0 && e.r < result.repeats ).map( ( e ) => {
      const scale = Hrf.peak( e.duration , p );
      const s = this.shading( instances , e , p , result.t );
      return { j: e.j , r: e.r , earlier: s.earlier.map( ( v ) => v * scale ) , next: s.next.map( ( v ) => v * scale ) };
    } );
  },

  // The responses of the trials around the drawn ones (r < 0, and r >= drawn),
  // on result.t and in the chart's units: the neighbours the shading and the
  // overlap numbers count, for the chart to draw dashed.
  //   [{ j, r, values[] }]
  neighbourCurves( result , p , drawn ) {
    const k = this.neighbourCount( result.traces , result.period , p );
    return this.instances( result.traces , result.period , -k , drawn - 1 + k )
      .filter( ( e ) => e.r < 0 || e.r >= drawn )
      .map( ( e ) => ( { j: e.j , r: e.r , values: result.t.map( ( x ) => x > e.onset ? Hrf.boxcar( x , e.onset , e.duration , p ) : 0 ) } ) )
      .filter( ( c ) => c.values.some( ( v ) => Math.abs( v ) > 1e-4 ) );
  },

  // -- one run ---------------------------------------------------------------

  run( doc , run , seed ) {
    const p = doc.hrf;
    const plan = Compile.runPlans( doc , { id: "" } , run.id , { seed: seed , scanner: "simulate" , instructions: false } )[ 0 ];
    const tr = plan.scanner.tr;
    const regs = this.regressors( doc );
    const index = new Map( regs.map( ( r , i ) => [ r.key , i ] ) );
    const events = [];
    plan.segments.forEach( ( segment , i ) => {
      const from = plan.trace[ i ];
      if ( !from ) return;
      const reg = index.get( from.trial_type + ":" + from.phase );
      if ( reg === undefined ) return;
      events.push( { reg: reg , onset: segment.onset , duration: segment.duration , trial: segment.trial } );
    } );
    const used = regs.map( ( _ , i ) => events.some( ( e ) => e.reg === i ) );
    const columnsUsed = regs.filter( ( _ , i ) => used[ i ] );
    const volumes = Math.min( this.MAX_VOLUMES , Math.max( 1 , Math.ceil( plan.total_seconds / tr - 1e-9 ) ) );
    const result = {
      plan: plan , tr: tr , volumes: volumes , total: plan.total_seconds , regressors: columnsUsed ,
      events: [] , contrasts: [] , correlations: [] , vif: [] , maxVif: null , maxCorrelation: null ,
      duty: 0 , singleTrial: 0 , stacking: 0 , sustain: null , series: null ,
    };
    if ( !columnsUsed.length ) return result;
    const remap = new Map();
    regs.forEach( ( _ , i ) => { if ( used[ i ] ) remap.set( i , remap.size ); } );
    result.events = events.map( ( e ) => Object.assign( {} , e , { reg: remap.get( e.reg ) } ) );

    const column = ( list ) => {
      const c = new Float64Array( volumes );
      list.forEach( ( e ) => {
        const start = Math.max( 0 , Math.floor( e.onset / tr ) );
        const stop = Math.min( volumes , Math.ceil( ( e.onset + e.duration + p.span ) / tr ) + 1 );
        for ( let k = start; k < stop; k += 1 ) c[ k ] += Hrf.boxcar( k * tr , e.onset , e.duration , p );
      } );
      return c;
    };
    const task = columnsUsed.map( ( _ , i ) => column( result.events.filter( ( e ) => e.reg === i ) ) );
    const drift = this.drift( volumes );
    const X = task.concat( drift );
    const inverse = this.invert( this.gram( X ) );
    const width = X.length;
    const contrast = ( weights ) => {
      const c = new Array( width ).fill( 0 );
      weights.forEach( ( [ i , w ] ) => { c[ i ] = w; } );
      return inverse ? this.contrastEfficiency( inverse , c ) : 0;
    };
    columnsUsed.forEach( ( reg , i ) => result.contrasts.push( { label: reg.label , vs: null , efficiency: contrast( [ [ i , 1 ] ] ) } ) );
    // Differences between conditions: regressors from different trial types.
    for ( let a = 0; a < columnsUsed.length && result.contrasts.length < 40; a += 1 ) {
      for ( let b = a + 1; b < columnsUsed.length && result.contrasts.length < 40; b += 1 ) {
        if ( columnsUsed[ a ].trial_type === columnsUsed[ b ].trial_type ) continue;
        result.contrasts.push( { label: columnsUsed[ a ].label , vs: columnsUsed[ b ].label , efficiency: contrast( [ [ a , 1 ] , [ b , -1 ] ] ) } );
      }
    }
    result.correlations = task.map( ( a , i ) => task.map( ( b , j ) => ( i === j ? 1 : this.correlation( a , b ) ) ) );
    if ( task.length > 1 ) {
      const ri = this.invert( result.correlations );
      result.vif = ri ? ri.map( ( row , i ) => row[ i ] ) : task.map( () => Infinity );
      result.maxVif = Math.max( ...result.vif );
      let worst = 0;
      result.correlations.forEach( ( row , i ) => row.forEach( ( r , j ) => { if ( i !== j ) worst = Math.max( worst , Math.abs( r ) ); } ) );
      result.maxCorrelation = worst;
    } else {
      result.vif = [ 1 ];
    }
    result.duty = plan.total_seconds > 0 ? result.events.reduce( ( sum , e ) => sum + e.duration , 0 ) / plan.total_seconds : 0;
    result.singleTrial = this.singleTrial( result.events , volumes , tr , drift , p );
    Object.assign( result , this.signalShape( task , result.events , volumes , tr , p ) );
    result.series = this.series( result.events , columnsUsed.length , plan.total_seconds , p );
    return result;
  },

  // How the predicted task signal behaves between the first event and the
  // end of the last, summed over every regressor.
  //   stacking  its peak over the peak of one trial on its own (the median
  //             trial's, since jitter makes them differ): above 1, trials add
  //             up; 1, they stay apart
  //   sustain   its median as a share of its 95th percentile (the old duty
  //             cycle): near 1 it stays up, near 0 it falls back between
  //             events. null for a run too short to say
  signalShape( task , events , volumes , tr , p ) {
    const firstOnset = events.reduce( ( low , e ) => Math.min( low , e.onset ) , Infinity );
    const lastEnd = events.reduce( ( high , e ) => Math.max( high , e.onset + e.duration ) , 0 );
    const signal = [];
    for ( let k = Math.max( 0 , Math.floor( firstOnset / tr ) ); k < Math.min( volumes , Math.ceil( lastEnd / tr ) ); k += 1 ) {
      signal.push( task.reduce( ( sum , column ) => sum + column[ k ] , 0 ) );
    }
    const sorted = signal.slice().sort( ( a , b ) => a - b );
    const ceiling = sorted[ Math.floor( sorted.length * 0.95 ) ];
    const sustain = sorted.length > 8 && ceiling > 0 ? Math.max( 0 , Math.min( 1 , sorted[ Math.floor( sorted.length * 0.5 ) ] / ceiling ) ) : null;
    const trials = new Map();
    events.forEach( ( e ) => {
      if ( !trials.has( e.trial ) ) trials.set( e.trial , [] );
      trials.get( e.trial ).push( e );
    } );
    // Every trial would be slow on a long run, and a spread of them says the same.
    const all = Array.from( trials.values() );
    const step = Math.max( 1 , Math.ceil( all.length / this.MAX_PEAK_TRIALS ) );
    const peaks = all.filter( ( _ , i ) => i % step === 0 ).map( ( list ) => this.trialPeak( list , p ) ).sort( ( a , b ) => a - b );
    const typical = peaks[ Math.floor( peaks.length / 2 ) ] || 0;
    return { stacking: typical > 0 && sorted.length ? sorted[ sorted.length - 1 ] / typical : 0 , sustain: sustain };
  },

  // The highest one trial's events reach with nothing else around them.
  trialPeak( list , p ) {
    const start = list[ 0 ].onset;
    const end = list.reduce( ( high , e ) => Math.max( high , e.onset + e.duration ) , start ) + p.span;
    let peak = 0;
    for ( let t = start; t <= end; t += 0.25 ) {
      peak = Math.max( peak , list.reduce( ( sum , e ) => sum + Hrf.boxcar( t , e.onset , e.duration , p ) , 0 ) );
    }
    return peak;
  },

  // Least-squares-all: one column per modelled event (up to MAX_LSA of them,
  // evenly spread). The mean variance of those betas is what trial-by-trial
  // analysis pays; its inverse is reported.
  singleTrial( events , volumes , tr , drift , p ) {
    if ( events.length < 2 ) return 0;
    const step = Math.max( 1 , Math.ceil( events.length / this.MAX_LSA ) );
    const picked = events.filter( ( _ , i ) => i % step === 0 );
    if ( picked.length < 2 ) return 0;
    const columns = picked.map( ( e ) => {
      const c = new Float64Array( volumes );
      const start = Math.max( 0 , Math.floor( e.onset / tr ) );
      const stop = Math.min( volumes , Math.ceil( ( e.onset + e.duration + p.span ) / tr ) + 1 );
      for ( let k = start; k < stop; k += 1 ) c[ k ] = Hrf.boxcar( k * tr , e.onset , e.duration , p );
      return c;
    } ).concat( drift );
    const xtx = this.gram( columns );
    xtx.forEach( ( row , i ) => { row[ i ] += 1e-8; } );
    const inverse = this.invert( xtx );
    if ( !inverse ) return 0;
    let total = 0;
    for ( let i = 0; i < picked.length; i += 1 ) total += inverse[ i ][ i ];
    const mean = total / picked.length;
    return mean > 0 ? 1 / mean : 0;
  },

  // Each regressor finely sampled, for the plot.
  series( events , count , total , p ) {
    const end = total + p.span / 2;
    const dt = Math.max( 0.1 , end / this.PLOT_POINTS );
    const n = Math.floor( end / dt ) + 1;
    const t = Array.from( { length: n } , ( _ , i ) => Math.round( i * dt * 1000 ) / 1000 );
    const values = Array.from( { length: count } , () => new Float64Array( n ) );
    events.forEach( ( e ) => {
      const start = Math.max( 0 , Math.floor( e.onset / dt ) );
      const stop = Math.min( n , Math.ceil( ( e.onset + e.duration + p.span ) / dt ) + 1 );
      for ( let k = start; k < stop; k += 1 ) values[ e.reg ][ k ] += Hrf.boxcar( t[ k ] , e.onset , e.duration , p );
    } );
    return { t: t , values: values.map( ( v ) => Array.from( v ) ) };
  },

  // -- linear algebra ------------------------------------------------------

  drift( volumes ) {
    const intercept = new Float64Array( volumes ).fill( 1 );
    const linear = new Float64Array( volumes );
    const quadratic = new Float64Array( volumes );
    for ( let k = 0; k < volumes; k += 1 ) {
      const x = volumes > 1 ? ( 2 * k ) / ( volumes - 1 ) - 1 : 0;
      linear[ k ] = x;
      quadratic[ k ] = 1.5 * x * x - 0.5;
    }
    return [ intercept , linear , quadratic ];
  },

  gram( columns ) {
    const n = columns.length;
    const out = Array.from( { length: n } , () => new Array( n ).fill( 0 ) );
    for ( let a = 0; a < n; a += 1 ) {
      for ( let b = a; b < n; b += 1 ) {
        let total = 0;
        const ca = columns[ a ];
        const cb = columns[ b ];
        for ( let k = 0; k < ca.length; k += 1 ) total += ca[ k ] * cb[ k ];
        out[ a ][ b ] = total;
        out[ b ][ a ] = total;
      }
    }
    return out;
  },

  // Gauss-Jordan with partial pivoting; null if singular.
  invert( matrix ) {
    const n = matrix.length;
    const m = matrix.map( ( row , i ) => row.slice().concat( Array.from( { length: n } , ( _ , j ) => ( i === j ? 1 : 0 ) ) ) );
    for ( let col = 0; col < n; col += 1 ) {
      let pivot = col;
      for ( let row = col + 1; row < n; row += 1 ) if ( Math.abs( m[ row ][ col ] ) > Math.abs( m[ pivot ][ col ] ) ) pivot = row;
      if ( Math.abs( m[ pivot ][ col ] ) < 1e-12 ) return null;
      [ m[ col ] , m[ pivot ] ] = [ m[ pivot ] , m[ col ] ];
      const lead = m[ col ][ col ];
      for ( let k = 0; k < 2 * n; k += 1 ) m[ col ][ k ] /= lead;
      for ( let other = 0; other < n; other += 1 ) {
        const factor = m[ other ][ col ];
        if ( other === col || factor === 0 ) continue;
        for ( let k = 0; k < 2 * n; k += 1 ) m[ other ][ k ] -= factor * m[ col ][ k ];
      }
    }
    return m.map( ( row ) => row.slice( n ) );
  },

  correlation( a , b ) {
    const n = Math.min( a.length , b.length );
    if ( !n ) return 0;
    let ma = 0;
    let mb = 0;
    for ( let i = 0; i < n; i += 1 ) { ma += a[ i ]; mb += b[ i ]; }
    ma /= n;
    mb /= n;
    let num = 0;
    let da = 0;
    let db = 0;
    for ( let i = 0; i < n; i += 1 ) {
      const x = a[ i ] - ma;
      const y = b[ i ] - mb;
      num += x * y;
      da += x * x;
      db += y * y;
    }
    return da > 0 && db > 0 ? num / Math.sqrt( da * db ) : 0;
  },

  contrastEfficiency( inverse , c ) {
    let total = 0;
    for ( let i = 0; i < c.length; i += 1 ) {
      if ( !c[ i ] ) continue;
      for ( let j = 0; j < c.length; j += 1 ) total += c[ i ] * inverse[ i ][ j ] * c[ j ];
    }
    return total > 0 ? 1 / total : 0;
  },

  // 0.0001234 -> "1.23e-4", 12.345 -> "12.3": efficiencies span decades.
  format( x ) {
    if ( x == null || !Number.isFinite( x ) ) return "–";
    if ( x === 0 ) return "0";
    const a = Math.abs( x );
    if ( a >= 1000 || a < 0.01 ) return x.toExponential( 2 );
    return x.toPrecision( 3 );
  },
};
