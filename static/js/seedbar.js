// The draw being looked at: which seed and whose study the Runs, Sessions
// and Setup screens show the generated trials of. It starts on the design's
// locked seed and lives only in this browser tab, so trying seeds with the
// dice changes nothing until someone locks one.
//
// One seed (with a participant's label, when each participant gets their
// own order) reproduces every trial of the study exactly: Compile.study.
const Draw = {
  seed: 0,            // 0: follow the locked seed (or a fresh one if none)
  participant: null,  // null: the first calendar participant, if any
  playedAs: {},       // screen key -> what the "Played as" select picked

  currentSeed() {
    if ( this.seed > 0 ) return this.seed;
    const locked = Doc.doc.schedule.seed;
    if ( locked > 0 ) return locked;
    this.seed = Compile.newSeed() || 1;
    return this.seed;
  },

  currentParticipant() {
    const people = Doc.doc.calendar.participants;
    if ( this.participant !== null && ( this.participant === "" || people.some( ( p ) => p.label === this.participant ) ) ) return this.participant;
    return people.length ? people[ 0 ].label : "";
  },

  options() {
    return { seed: this.currentSeed() , participant: this.currentParticipant() , scanner: "wait" , revision: Doc.revision };
  },

  copy( seed ) {
    const text = String( seed );
    const done = () => Dom.toast( Ui.t( "draw.copied" ).replace( "{seed}" , text ) , "ok" );
    // Where the clipboard is refused, the seed is still shown to copy by hand.
    const show = () => Dom.toast( Ui.t( "draw.copy_prompt" ) + " " + text , "ok" );
    if ( navigator.clipboard && navigator.clipboard.writeText ) navigator.clipboard.writeText( text ).then( done ).catch( show );
    else show();
  },

  lock( seed ) {
    Doc.change( Ui.t( "undo.order_shuffled" ) , ( d ) => {
      d.schedule.seed = seed;
      d.schedule.shuffled_at = new Date().toISOString();
      d.schedule.shuffled_by = App.currentUser ? App.currentUser.display_name : "";
    } );
    this.seed = 0;
  },

  // Seed, dice, copy, lock, and whose study: one row. repaint redraws the
  // screen it sits on after the seed or participant changes.
  bar( repaint ) {
    const t = ( key ) => Ui.t( key );
    const seed = this.currentSeed();
    const locked = Doc.doc.schedule.seed;
    const input = Ui.input( "number" , seed , ( v ) => {
      this.seed = Math.max( 1 , Math.min( 1e9 , Math.round( Number( v ) ) || 1 ) );
      repaint();
    } , { min: 1 , step: 1 , key: "draw.seed" } );
    input.disabled = false;
    input.classList.add( "draw-seed" );
    input.setAttribute( "aria-label" , t( "draw.seed" ) );
    const parts = [
      Dom.el( "span" , { class: "small text-body-secondary" , text: t( "draw.seed" ) } ),
      input,
      Ui.icon( "dice-5" , t( "draw.dice" ) , () => { this.seed = Compile.newSeed() || 1; repaint(); } ),
      Ui.icon( "clipboard" , t( "draw.copy" ) , () => this.copy( seed ) ),
    ];
    if ( locked > 0 && seed !== locked ) parts.push( Ui.button( t( "draw.use_locked" ) , "lock" , () => { this.seed = 0; repaint(); } , { small: true } ) );
    if ( seed !== locked ) parts.push( Ui.button( t( "draw.lock" ) , "lock-fill" , () => this.lock( seed ) , { small: true , editOnly: true } ) );
    else parts.push( Dom.el( "span" , { class: "badge text-bg-secondary" , text: t( "draw.is_locked" ) } ) );
    const people = Doc.doc.calendar.participants;
    if ( people.length ) {
      const who = Ui.select( this.currentParticipant() , [ [ "" , t( "draw.nobody" ) ] ].concat( people.map( ( p ) => [ p.label , p.label ] ) ) , ( v ) => { this.participant = v; repaint(); } , { small: true , key: "draw.participant" } );
      who.disabled = false;
      who.classList.add( "w-auto" );
      who.setAttribute( "aria-label" , t( "draw.participant" ) );
      parts.push( Dom.el( "span" , { class: "small text-body-secondary ms-2" , text: t( "draw.participant" ) } ) , who );
    }
    return Dom.el( "div" , { class: "draw-bar d-flex flex-wrap align-items-center gap-2 mb-2" , children: parts } );
  },

  // The trial list of some plans, as Report's locked order shows it.
  table( id , title , plans ) {
    const f = ( x ) => Tables.f( x , 2 );
    return {
      id: id , title: title,
      columns: [ Ui.t( "report.lock_col_run" ) , Ui.t( "report.lock_col_trial" ) , Ui.t( "report.lock_col_block" ) , Ui.t( "report.lock_col_type" ) , Ui.t( "report.lock_col_item" ) , Ui.t( "report.lock_col_onset" ) , Ui.t( "report.lock_col_phases" ) ],
      rows: Compile.schedule( plans ).map( ( r ) => [ r.run , r.trial , r.block , r.trial_type , r.item , f( r.onset ) , r.phases.map( ( p ) => p.name + " " + f( p.duration ) ).join( ", " ) ] ),
    };
  },

  // The visits of the current participant's study that play a session (by
  // id) or a run (by id): [{ visit, session }].
  visitsOf( kind , id ) {
    return Compile.visitSequence( Doc.doc , this.currentParticipant() )
      .map( ( session , index ) => ( { visit: index + 1 , session: session } ) )
      .filter( ( v ) => v.session && ( kind === "session" ? v.session.id === id : Timing.playedSteps( v.session , Doc.doc ).some( ( st ) => st.kind === "run" && st.run === id ) ) );
  },

  // "Generated order": the seed bar, which visit to show, and its trials.
  // kind "run" also offers the run played alone.
  section( kind , thing , repaint ) {
    const t = ( key ) => Ui.t( key );
    const key = kind + ":" + thing.id;
    const visits = this.visitsOf( kind , thing.id );
    const choices = ( kind === "run" ? [ [ "alone" , t( "draw.alone" ) ] ] : [] ).concat( visits.map( ( v ) => [ String( v.visit ) , t( "draw.visit" ).replace( "{n}" , v.visit ).replace( "{session}" , v.session.name || t( "sessions.unnamed" ) ) ] ) );
    const parts = [ this.bar( repaint ) ];
    if ( !choices.length ) {
      parts.push( Ui.muted( t( "draw.no_visits" ) ) );
      return Ui.section( t( "draw.heading" ) , parts , { fold: "draw." + kind , help: t( "draw.help" ) } );
    }
    let picked = this.playedAs[ key ];
    if ( !choices.some( ( c ) => c[ 0 ] === picked ) ) picked = choices[ 0 ][ 0 ];
    const select = Ui.select( picked , choices , ( v ) => { this.playedAs[ key ] = v; repaint(); } , { small: true , key: "draw.played." + kind } );
    select.disabled = false;
    select.classList.add( "w-auto" );
    parts.push( Dom.el( "div" , { class: "draw-played d-flex align-items-center gap-2 mb-2" , children: [ Dom.el( "span" , { class: "small text-body-secondary text-nowrap" , text: t( "draw.played_as" ) } ) , select ] } ) );
    let plans = [];
    try {
      const options = this.options();
      if ( picked === "alone" ) plans = Compile.runPlans( Doc.doc , { id: Doc.id } , thing.id , options );
      else {
        const visit = Number( picked );
        const at = visits.find( ( v ) => v.visit === visit );
        plans = Compile.sessionPlans( Doc.doc , { id: Doc.id } , at.session.id , Object.assign( options , { visit: visit } ) );
        if ( kind === "run" ) plans = plans.filter( ( p ) => p.run.id === thing.id );
      }
    } catch ( error ) {
      parts.push( Ui.muted( t( "run.compile_failed" ) + " " + error.message ) );
      return Ui.section( t( "draw.heading" ) , parts , { fold: "draw." + kind , help: t( "draw.help" ) } );
    }
    const warnings = plans.length ? plans[ 0 ].warnings || [] : [];
    const reused = Array.from( new Set( warnings.filter( ( w ) => w.kind === "reused" ).map( ( w ) => w.list ) ) );
    if ( reused.length ) parts.push( Ui.muted( t( "run.items_reused" ).replace( "{lists}" , reused.join( ", " ) ) ) );
    parts.push( Dom.el( "div" , { class: "locked-list" , children: [ Tables.view( this.table( "draw-" + key , thing.name || t( "draw.heading" ) , plans ) ) ] } ) );
    return Ui.section( t( "draw.heading" ) , parts , { fold: "draw." + kind , help: t( "draw.help" ) } );
  },
};
