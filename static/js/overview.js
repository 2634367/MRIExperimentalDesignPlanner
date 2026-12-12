// The Overview screen: the experiment's name, the scanner hours you have,
// and how they are split. There is no optimiser: you set how many of each
// session every participant does and how many participants there are, and
// the bar shows what that costs against the hours available. The trial
// counts and prompt usage below follow from those numbers.
const Overview = {
  name: "overview",

  render( root ) {
    const doc = Doc.doc;
    const budget = Timing.budget( doc );
    root.replaceChildren();

    // What to fix first: the list each finding links from.
    root.appendChild( Ui.section( Ui.t( "overview.problems" ) , Designer.problemList( Validate.check( doc ) ) ) );

    root.appendChild( Ui.section( Ui.t( "overview.section_experiment" ) , [ Ui.row( [
      Ui.field( "overview.name" , Ui.text( doc.name , ( v ) => {
        if ( !v.trim() ) return Designer.refresh();
        Doc.change( Ui.t( "undo.experiment_renamed" ) , ( d ) => { d.name = v.trim(); } );
      } , { key: "exp.name" } ) , { col: "col-md-6" } ),
      Ui.field( "overview.notes" , Ui.text( doc.notes , ( v ) => Doc.change( Ui.t( "undo.experiment_changed" ) , ( d ) => { d.notes = v; } ) , { key: "exp.notes" } ) , { col: "col-md" } ),
    ] ) , this.identity( doc ) ] ) );

    // Hours.
    const hours = Dom.el( "div" );
    hours.appendChild( Ui.row( [
      Ui.field( "overview.hours" , Ui.number( doc.budget.hours_available , ( v ) => Doc.change( Ui.t( "undo.budget_changed" ) , ( d ) => { d.budget.hours_available = Math.max( 0 , v ); } ) , { key: "bud.hours" , min: 0 , step: 0.5 } ) , { col: "col-6 col-md-3" } ),
      Ui.field( "overview.participants" , this.stepper( doc.budget.participants , ( v ) => Doc.change( Ui.t( "undo.budget_changed" ) , ( d ) => { d.budget.participants = Math.max( 0 , v ); } , { merge: "participants" } ) , "bud.people" ) , { col: "col-6 col-md-3" } ),
      Dom.el( "div" , { class: "col-md" , children: [ this.summary( budget ) ] } ),
    ] ) );
    hours.appendChild( this.bar( doc , budget ) );
    hours.appendChild( this.split( doc , budget ) );

    // Sessions and their counts.
    const table = Dom.el( "table" , { class: "table align-middle mt-3" } );
    table.appendChild( Dom.el( "thead" , { children: [ Dom.el( "tr" , { children: [
      Dom.el( "th" , { text: Ui.t( "overview.session" ) } ),
      Dom.el( "th" , { text: Ui.t( "overview.length" ) } ),
      Dom.el( "th" , { text: Ui.t( "overview.per_participant" ) } ),
      Dom.el( "th" , { class: "text-end" , text: Ui.t( "overview.hours_total" ) } ),
    ] } ) ] } ) );
    const body = Dom.el( "tbody" );
    budget.rows.forEach( ( row , index ) => {
      const link = Dom.el( "a" , { text: row.session.name || Ui.t( "sessions.unnamed" ) , attrs: { href: Nav.url( "sessions" , row.session.id ) } } );
      link.addEventListener( "click" , () => Sessions.focus( row.session.id ) );
      const swatch = Dom.el( "span" , { class: "swatch me-2" } );
      swatch.style.background = this.color( index );
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { children: [ swatch , link ] } ),
        Dom.el( "td" , { class: "small" , text: Timing.clock( row.info.seconds.mean ) } ),
        Dom.el( "td" , { children: [ this.stepper( row.session.count , ( v ) => Doc.change( Ui.t( "undo.session_count" ) , ( d ) => {
          const s = d.sessions.find( ( x ) => x.id === row.session.id );
          if ( s ) s.count = Math.max( 0 , v );
        } , { merge: "count:" + row.session.id } ) , "count." + row.session.id ) ] } ),
        Dom.el( "td" , { class: "text-end" , text: Timing.hours( row.hours * doc.budget.participants ) } ),
      ] } ) );
    } );
    if ( !budget.rows.length ) body.appendChild( Dom.el( "tr" , { children: [ Dom.el( "td" , { attrs: { colspan: "4" } , children: [ Ui.empty( Ui.t( "overview.no_sessions" ) ) ] } ) ] } ) );
    table.appendChild( body );
    hours.appendChild( Dom.el( "div" , { class: "table-responsive" , children: [ table ] } ) );
    const data = Timing.dataVolume( doc );
    if ( data.perParticipant > 0 ) {
      let text = Ui.t( "overview.data_total" ).replace( "{each}" , Timing.size( data.perParticipant ) ).replace( "{all}" , Timing.size( data.total ) );
      if ( data.unsized ) text += " " + Ui.t( "overview.data_unsized" ).replace( "{n}" , data.unsized );
      hours.appendChild( Ui.muted( text , "mb-2" ) );
    }
    hours.appendChild( Tables.actions( () => Tables.budget( Doc.doc ) ) );
    root.appendChild( Ui.section( Ui.t( "overview.budget" ) , hours ) );
    if ( budget.rows.length ) root.appendChild( Ui.section( Ui.t( "figures.heading" ) , Charts.figure( ( light , width ) => Figures.overview( Doc.doc , light , width ) , "overview" , { fit: true } ) , { fold: "overview.figure" } ) );
    root.appendChild( this.calendar( doc ) );

    // Your own limits: over one is a warning below, never a refusal.
    const limit = ( key , field , step ) => Ui.field( "overview." + key , Ui.number( doc.limits[ field ] , ( v ) => Doc.change( Ui.t( "undo.budget_changed" ) , ( d ) => { d.limits[ field ] = Math.max( 0 , v ); } ) , { key: "lim." + field , min: 0 , step: step } ) , { col: "col-md-4" } );
    root.appendChild( Ui.section( Ui.t( "overview.limits" ) , [
      Ui.row( [ limit( "limit_run" , "max_run_minutes" , 1 ) , limit( "limit_session" , "max_session_minutes" , 5 ) , limit( "limit_runs" , "max_runs_per_session" , 1 ) ] ),
    ] , { help: Ui.t( "overview.limits_help" ) } ) );

    // What that buys.
    const totals = Dom.el( "div" , { class: "row g-3" } );
    totals.appendChild( Dom.el( "div" , { class: "col-md-6" , children: [ Ui.section( Ui.t( "overview.trials_heading" ) , this.trialTotals( doc , budget ) , { extra: "h-100 mb-0" } ) ] } ) );
    totals.appendChild( Dom.el( "div" , { class: "col-md-6" , children: [ Ui.section( Ui.t( "overview.lists_heading" ) , this.listUsage( doc ) , { extra: "h-100 mb-0" } ) ] } ) );
    root.appendChild( Dom.el( "div" , { class: "mb-3" , children: [ totals ] } ) );

  },

  // Who the exports say this is. Each saves on its own, like the name.
  identity( doc ) {
    const field = ( key , name ) => Ui.field( "overview." + key , Ui.text( doc.meta[ name ] , ( v ) => Doc.change( Ui.t( "undo.experiment_changed" ) , ( d ) => { d.meta[ name ] = v.trim(); } ) , { key: "exp." + name } ) , { col: "col-md-4" } );
    return Ui.row( [ field( "investigator" , "investigator" ) , field( "institution" , "institution" ) , field( "design_id" , "design_id" ) ] , "mt-1" );
  },

  // Where the hours go, and whether the overhead is charged to them.
  split( doc , budget ) {
    const box = Dom.el( "div" , { class: "d-flex flex-wrap gap-3 align-items-center mt-2" } );
    box.appendChild( Dom.el( "span" , { class: "small" , text: Ui.t( "overview.split" ).replace( "{functional}" , Timing.hours( budget.functional ) ).replace( "{overhead}" , Timing.hours( budget.overhead ) ) } ) );
    box.appendChild( Ui.check( doc.budget.count_overhead , Ui.t( "overview.count_overhead" ) , ( v ) => Doc.change( Ui.t( "undo.budget_changed" ) , ( d ) => { d.budget.count_overhead = v; } ) , { key: "bud.overhead" } ) );
    return box;
  },

  // Whether the study fits the scanner booking. A readout and a warning below,
  // never a limit on anything.
  calendar( doc ) {
    const calendar = Timing.calendar( doc );
    const field = ( key , name , step ) => Ui.field( "overview." + key , Ui.number( doc.budget[ name ] , ( v ) => Doc.change( Ui.t( "undo.budget_changed" ) , ( d ) => { d.budget[ name ] = Math.max( 0 , v ); } ) , { key: "bud." + name , min: 0 , step: step } ) , { col: "col-6 col-md-3" } );
    let text = Ui.t( "overview.calendar_unset" );
    if ( calendar.set ) {
      text = Ui.t( doc.budget.weeks_available > 0 ? "overview.weeks_needed" : "overview.weeks_needed_open" )
        .replace( "{needed}" , calendar.weeksNeeded ).replace( "{available}" , calendar.weeksAvailable )
        .replace( "{sessions}" , calendar.sessions ).replace( "{each}" , doc.budget.sessions_per_week );
    }
    const readout = Dom.el( "div" , { class: "budget-summary" + ( calendar.fits ? "" : " over" ) , children: [ Dom.el( "div" , { text: text } ) ] } );
    return Ui.section( Ui.t( "overview.calendar" ) , [ Ui.row( [
      field( "sessions_per_week" , "sessions_per_week" , 1 ),
      field( "weeks_available" , "weeks_available" , 1 ),
      Dom.el( "div" , { class: "col-md" , children: [ readout ] } ),
    ] ) ] , { help: Ui.t( "overview.calendar_help" ) } );
  },

  color( index ) {
    return [ "#4c78a8" , "#f58518" , "#54a24b" , "#e45756" , "#72b7b2" , "#b279a2" , "#eeca3b" , "#9d755d" ][ index % 8 ];
  },

  // − [n] +, one undo step for a burst of clicks.
  stepper( value , commit , key ) {
    const group = Dom.el( "div" , { class: "input-group stepper" } );
    const minus = Ui.button( "" , "dash-lg" , () => commit( value - 1 ) , { title: Ui.t( "ui.less" ) } );
    const plus = Ui.button( "" , "plus-lg" , () => commit( value + 1 ) , { title: Ui.t( "ui.more" ) } );
    const input = Ui.number( value , ( v ) => commit( Math.round( v ) ) , { key: key , min: 0 , step: 1 } );
    minus.disabled = Ui.readOnly() || value <= 0;
    plus.disabled = Ui.readOnly();
    minus.setAttribute( "data-key" , key + ".minus" );
    plus.setAttribute( "data-key" , key + ".plus" );
    group.append( minus , input , plus );
    return group;
  },

  summary( budget ) {
    const over = budget.available > 0 && budget.used > budget.available;
    const text = Ui.t( over ? "overview.summary_over" : "overview.summary" )
      .replace( "{used}" , Timing.hours( budget.used ) )
      .replace( "{available}" , Timing.hours( budget.available ) )
      .replace( "{left}" , Timing.hours( Math.abs( budget.left ) ) )
      .replace( "{each}" , Timing.hours( budget.perParticipant ) );
    const box = Dom.el( "div" , { class: "budget-summary" + ( over ? " over" : "" ) , children: [ Dom.el( "div" , { text: text } ) ] } );
    if ( budget.perParticipant > 0 && budget.available > 0 ) {
      const fit = Math.floor( budget.available / budget.perParticipant + 1e-9 );
      box.appendChild( Dom.el( "div" , { class: "small text-body-secondary" , text: Ui.t( "overview.fits" ).replace( "{count}" , fit ) } ) );
    }
    return box;
  },

  // Hours used per session type, against the hours available.
  bar( doc , budget ) {
    const scale = Math.max( budget.available , budget.used , 1e-9 );
    const track = Dom.el( "div" , { class: "budget-bar mt-2" } );
    budget.rows.forEach( ( row , index ) => {
      const hours = row.hours * doc.budget.participants;
      if ( hours <= 0 ) return;
      const part = Dom.el( "div" , { class: "budget-part" , attrs: { title: ( row.session.name || "" ) + ": " + Timing.hours( hours ) } } );
      part.style.width = ( ( hours / scale ) * 100 ).toFixed( 3 ) + "%";
      part.style.background = this.color( index );
      track.appendChild( part );
    } );
    if ( budget.available > 0 ) {
      const mark = Dom.el( "div" , { class: "budget-mark" , attrs: { title: Ui.t( "overview.available_mark" ) } } );
      mark.style.left = ( ( budget.available / scale ) * 100 ).toFixed( 3 ) + "%";
      track.appendChild( mark );
    }
    return track;
  },

  trialTotals( doc , budget ) {
    if ( !doc.trial_types.length ) return Ui.muted( Ui.t( "trials.none" ) );
    const table = Dom.el( "table" , { class: "table table-sm" } );
    const body = Dom.el( "tbody" );
    doc.trial_types.forEach( ( tt ) => {
      const swatch = Dom.el( "span" , { class: "swatch me-2" } );
      swatch.style.background = tt.color;
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { children: [ swatch , Dom.el( "span" , { text: tt.name || Ui.t( "trials.unnamed" ) } ) ] } ),
        Dom.el( "td" , { class: "text-end" , text: String( budget.counts[ tt.id ] || 0 ) } ),
        Dom.el( "td" , { class: "text-end small text-body-secondary" , text: doc.budget.participants ? Ui.t( "overview.each" ).replace( "{count}" , Math.round( ( budget.counts[ tt.id ] || 0 ) / doc.budget.participants ) ) : "" } ),
      ] } ) );
    } );
    table.appendChild( body );
    return table;
  },

  listUsage( doc ) {
    if ( !doc.lists.length ) return Ui.muted( Ui.t( "lists.none" ) );
    const table = Dom.el( "table" , { class: "table table-sm" } );
    const body = Dom.el( "tbody" );
    doc.lists.forEach( ( list ) => {
      const users = Validate.usages( doc , "list" , list.id );
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { text: list.name || Ui.t( "lists.unnamed" ) } ),
        Dom.el( "td" , { class: "text-end" , text: Ui.t( "overview.items" ).replace( "{count}" , list.items.length ) } ),
        Dom.el( "td" , { class: "small text-body-secondary" , text: users.length ? users.join( ", " ) : Ui.t( "lists.unused" ) } ),
      ] } ) );
    } );
    table.appendChild( body );
    return table;
  },
};

// The Scanner & display screen: the settings every run plan carries.
const Settings = {
  name: "settings",

  render( root ) {
    const doc = Doc.doc;
    const set = ( section , field , label ) => ( v ) => Doc.change( Ui.t( label || "undo.settings_changed" ) , ( d ) => { d[ section ][ field ] = v; } );
    root.replaceChildren();
    // Every row is the same four columns, so fields line up down the page.
    const col = "col-sm-6 col-lg-3";
    const section = ( heading , rows ) => Ui.section( heading , rows );
    root.appendChild( section( Ui.t( "settings.scanner" ) , [ Ui.row( [
      Ui.field( "settings.tr" , Ui.number( doc.scanner.tr , set( "scanner" , "tr" ) , { key: "sc.tr" , min: 0.05 , step: 0.05 } ) , { col: col , help: Ui.t( "settings.tr_help" ) } ),
      Ui.field( "settings.dummy" , Ui.number( doc.scanner.dummy_volumes , ( v ) => set( "scanner" , "dummy_volumes" )( Math.max( 0 , Math.round( v ) ) ) , { key: "sc.dummy" , min: 0 , step: 1 } ) , { col: col , help: Ui.t( "settings.dummy_help" ) } ),
      Ui.field( "settings.trigger" , Ui.text( doc.scanner.trigger_key , set( "scanner" , "trigger_key" ) , { key: "sc.trigger" , maxlength: 20 } ) , { col: col , help: Ui.t( "settings.trigger_help" ) } ),
      Ui.field( "settings.t0" , Ui.select( doc.scanner.t0 , Schema.T0_MODES.map( ( m ) => [ m , Ui.t( "settings.t0_" + m ) ] ) , set( "scanner" , "t0" ) , { key: "sc.t0" } ) , { col: col , help: Ui.t( "settings.t0_help" ) } ),
    ] ) ] ) );
    root.appendChild( section( Ui.t( "settings.keys" ) , [ Ui.row( [
      Ui.field( "settings.quit_keys" , Ui.text( doc.keys.quit.join( ", " ) , ( v ) => Doc.change( Ui.t( "undo.settings_changed" ) , ( d ) => { d.keys.quit = v.split( /[\s,]+/ ).filter( Boolean ); } ) , { key: "keys.quit" } ) , { col: col , help: Ui.t( "settings.quit_help" ) } ),
      Ui.field( "settings.advance_keys" , Ui.text( doc.keys.advance.join( ", " ) , ( v ) => Doc.change( Ui.t( "undo.settings_changed" ) , ( d ) => { d.keys.advance = v.split( /[\s,]+/ ).filter( Boolean ); } ) , { key: "keys.adv" } ) , { col: col , help: Ui.t( "settings.advance_help" ) } ),
    ] ) ] ) );

    const display = section( Ui.t( "settings.display" ) , [ Ui.row( [
      Ui.field( "settings.background" , Ui.color( doc.display.background , set( "display" , "background" ) , { key: "d.bg" , hex: true } ) , { col: col } ),
      Ui.field( "settings.text_color" , Ui.color( doc.display.text_color , set( "display" , "text_color" ) , { key: "d.fg" , hex: true } ) , { col: col } ),
      Ui.field( "settings.font" , Ui.text( doc.display.font , set( "display" , "font" ) , { key: "d.font" } ) , { col: col } ),
      Ui.field( "settings.aspect" , Ui.select( String( doc.display.aspect ) , [ [ "1.6" , "16:10" ] , [ "1.7778" , "16:9" ] , [ "1.3333" , "4:3" ] , [ "1.25" , "5:4" ] ].concat(
        [ "1.6" , "1.7778" , "1.3333" , "1.25" ].includes( String( doc.display.aspect ) ) ? [] : [ [ String( doc.display.aspect ) , String( doc.display.aspect ) ] ] ) ,
      ( v ) => set( "display" , "aspect" )( Number( v ) ) , { key: "d.aspect" } ) , { col: col , help: Ui.t( "settings.aspect_help" ) } ),
    ] ) ] );
    root.appendChild( display );
    const sample = Display.screen( doc.display.aspect );
    Display.render( sample , [
      { kind: "text" , text: Ui.t( "settings.sample_text" ) , pos: [ 0 , 0.15 ] , height: 0.06 , color: doc.display.text_color , wrap: 1.2 },
      { kind: "text" , text: "+" , pos: [ 0 , -0.05 ] , height: 0.08 , color: doc.display.text_color , wrap: 1 },
    ] , { background: doc.display.background , font: doc.display.font } );
    const body = display.querySelector( ".card-body" );
    body.appendChild( Dom.el( "div" , { class: "settings-sample mt-3" , children: [ sample ] } ) );
    body.appendChild( Ui.muted( Ui.t( "settings.units_help" ) , "mt-2 mb-0" ) );
    root.appendChild( this.fixation( doc ) );
    root.appendChild( this.jitter( doc ) );
    root.appendChild( this.randomization( doc ) );
    root.appendChild( Inventory.section( doc ) );
  },

  // The one fixation mark, and how it looks. Every "fixation" layer shows it.
  fixation( doc ) {
    const left = Dom.el( "div" , { class: "col-xl-8" , children: [ LayerEditor.render( {
      layers: doc.fixation.layers , list: null , key: "fix" , mark: true,
      edit: ( label , fn ) => Doc.change( label , ( d ) => fn( d.fixation.layers ) ),
    } ) ] } );
    const box = Display.screen( doc.display.aspect );
    Display.preview( box , doc , doc.fixation.layers , null , null , ( sha ) => Doc.mediaUrl( sha ) );
    const right = Dom.el( "div" , { class: "col-xl-4" , children: [ box ] } );
    return Ui.section( Ui.t( "settings.fixation" ) , [ Dom.el( "div" , { class: "row g-3" , children: [ left , right ] } ) ] , { help: Ui.t( "settings.fixation_help" ) } );
  },

  // Where a participant's order comes from: the seed, whether it differs per
  // participant, and how many times trial types drawn "not until all are
  // shown (whole study)" cycle through their items.
  randomization( doc ) {
    const parts = [
      Draw.bar( () => Designer.repaint( this.name ) ),
      Dom.el( "div" , { class: "mt-2" , children: [ Ui.check( doc.schedule.per_participant , Ui.t( "overview.random_per_participant" ) , ( v ) => Doc.change( Ui.t( "undo.schedule_changed" ) , ( d ) => { d.schedule.per_participant = v; } ) , { key: "sched.perparticipant" } ) ] } ),
      Ui.muted( Ui.t( "overview.random_per_participant_help" ) ),
    ];
    // Shows over one participant's whole visit sequence, per trial type.
    const shown = {};
    doc.sessions.forEach( ( session ) => {
      const counts = Timing.session( doc , session ).counts;
      Object.keys( counts ).forEach( ( id ) => { shown[ id ] = ( shown[ id ] || 0 ) + counts[ id ] * session.count; } );
    } );
    const lines = [];
    doc.trial_types.filter( ( tt ) => tt.no_repeat === "study" && tt.list ).forEach( ( tt ) => {
      const list = doc.lists.find( ( l ) => l.id === tt.list );
      const items = list ? Compile.itemsFor( tt , list ).length : 0;
      const times = shown[ tt.id ] || 0;
      if ( !items || !times ) return;
      const cycles = Math.round( ( times / items ) * 10 ) / 10;
      lines.push( Ui.t( "overview.random_cycles" ).replace( "{name}" , tt.name || Ui.t( "trials.unnamed" ) ).replace( "{items}" , items ).replace( "{times}" , times ).replace( "{cycles}" , cycles ) );
    } );
    if ( lines.length ) lines.forEach( ( text ) => parts.push( Dom.el( "div" , { class: "small" , text: text } ) ) );
    else parts.push( Ui.muted( Ui.t( "overview.random_no_study" ) , "mb-0" ) );
    return Ui.section( Ui.t( "overview.random_heading" ) , parts , { help: Ui.t( "overview.random_help" ) } );
  },

  // How the design's jittered phases wait, and what that comes to.
  jitter( doc ) {
    const j = doc.jitter;
    const set = ( field ) => ( v ) => Doc.change( Ui.t( "undo.jitter_changed" ) , ( d ) => { d.jitter[ field ] = v; } );
    const col = "col-sm-6 col-lg-3";
    const fields = [ Ui.field( "settings.jitter_mode" , Ui.select( j.mode , Schema.JITTER_MODES.map( ( m ) => [ m , Ui.t( "trials.kind_" + m ) ] ) , set( "mode" ) , { key: "jit.mode" } ) , { col: col } ) ];
    if ( j.mode === "geometric" ) {
      fields.push( Ui.field( "settings.jitter_p" , Ui.number( j.p , set( "p" ) , { key: "jit.p" , min: 0.02 , max: 0.98 , step: 0.05 } ) , { col: col , help: Ui.t( "settings.jitter_p_help" ) } ) );
      fields.push( Ui.field( "settings.jitter_cap" , Ui.number( j.cap_trs , set( "cap_trs" ) , { key: "jit.cap" , min: 0 , step: 1 } ) , { col: col , help: Ui.t( "settings.jitter_cap_help" ) } ) );
    }
    if ( j.mode === "exponential" ) fields.push( Ui.field( "settings.jitter_scale" , Ui.number( j.scale , set( "scale" ) , { key: "jit.scale" , min: 0.05 , max: 5 , step: 0.05 } ) , { col: col } ) );
    const all = Schema.durations( doc );
    const parts = [ Ui.row( fields ) ];
    if ( !all.length ) {
      parts.push( Ui.muted( Ui.t( "settings.jitter_none" ) , "mt-2 mb-0" ) );
      return Ui.section( Ui.t( "settings.jitter" ) , parts );
    }
    parts.push( Ui.muted( Ui.t( "settings.jitter_following" ).replace( "{n}" , all.filter( ( d ) => d.inherit ).length ).replace( "{total}" , all.length ) , "mt-2" ) );
    doc.trial_types.forEach( ( tt ) => {
      if ( !tt.phases.some( ( p ) => p.duration.kind !== "fixed" ) ) return;
      const delta = Timing.flatDelta( doc , tt );
      const key = Math.abs( delta ) < 0.005 ? "settings.jitter_same" : delta < 0 ? "settings.jitter_saves" : "settings.jitter_costs";
      parts.push( Dom.el( "div" , { class: "small" , text: Ui.t( key ).replace( "{name}" , tt.name || Ui.t( "trials.unnamed" ) ).replace( "{seconds}" , Tables.f( Math.abs( delta ) , 2 ) ) } ) );
    } );
    parts.push( Tables.view( Tables.jitterAll( doc ) , { class: "mt-3" } ) );
    return Ui.section( Ui.t( "settings.jitter" ) , parts , { help: Ui.t( "settings.jitter_help" ) } );
  },
};
