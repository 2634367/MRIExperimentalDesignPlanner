// The Days screen: when each participant comes, and what that visit holds.
//
// doc.calendar keeps the participants (by BIDS label only) and the bookings:
// one participant doing one session on one date at one time. A day has no
// record of its own; it is simply the bookings that share its date, plus an
// optional note. Four views read the same bookings:
//
//   month          the study at a glance, a chip per booking
//   week           a week's bookings on a time axis, clashes in red
//   day            every booking expanded into its steps at clock times,
//                  down to the scanner card each run or scan uses
//   participants   who is booked, how far along they are, and their feeds
//
// Auto-fill drafts bookings from the budget (participants, sessions per week)
// and the visit order (doc.order, the Order screen), or the session counts
// when there is no order. It is a plain first-free-slot fill, not a solver:
// the result is a starting point to move about by hand.
//
// Dates are "YYYY-MM-DD" and times "HH:MM" in calendar.timezone, worked on as
// plain calendar dates (UTC arithmetic), so daylight saving never moves a
// booking. The server turns them into real instants for .ics feeds.
//
// estimate() writes each session's length and step outline into the
// document (session.estimate) on every change, so the server can describe a
// visit in a feed without timing anything itself. It is worked out from the
// document alone, so every browser writes the same thing.
const Days = {
  name: "days",
  // Which view shows, and the date it is on.
  view: "month",
  cursor: "",
  // A link just made: { kind, participant, urls } shown until the next one.
  freshFeed: null,
  feeds: [],
  feedsFor: "",

  // -- dates, as plain calendar days ----------------------------------------

  today() {
    const now = new Date();
    return now.getFullYear() + "-" + String( now.getMonth() + 1 ).padStart( 2 , "0" ) + "-" + String( now.getDate() ).padStart( 2 , "0" );
  },
  parse( date ) {
    const [ y , m , d ] = date.split( "-" ).map( Number );
    return new Date( Date.UTC( y , m - 1 , d ) );
  },
  format( time ) {
    return time.toISOString().slice( 0 , 10 );
  },
  addDays( date , n ) {
    const t = this.parse( date );
    t.setUTCDate( t.getUTCDate() + n );
    return this.format( t );
  },
  addMonths( date , n ) {
    const t = this.parse( date );
    t.setUTCDate( 1 );
    t.setUTCMonth( t.getUTCMonth() + n );
    return this.format( t );
  },
  // 1 Monday ... 7 Sunday.
  weekday( date ) {
    return ( ( this.parse( date ).getUTCDay() + 6 ) % 7 ) + 1;
  },
  monday( date ) {
    return this.addDays( date , 1 - this.weekday( date ) );
  },
  daysBetween( a , b ) {
    return Math.round( ( this.parse( b ) - this.parse( a ) ) / 86400000 );
  },
  minutes( time ) {
    const [ h , m ] = String( time || "0:0" ).split( ":" ).map( Number );
    return h * 60 + m;
  },
  clock( minutes ) {
    const m = ( ( Math.round( minutes ) % 1440 ) + 1440 ) % 1440;
    return String( Math.floor( m / 60 ) ).padStart( 2 , "0" ) + ":" + String( m % 60 ).padStart( 2 , "0" );
  },
  // "Tue 8 Dec 2026", in the reader's language.
  label( date , options ) {
    return this.parse( date ).toLocaleDateString( undefined , Object.assign( { timeZone: "UTC" , weekday: "short" , day: "numeric" , month: "short" , year: "numeric" } , options ) );
  },

  // -- what a booking is ----------------------------------------------------

  sessionOf( doc , booking ) {
    return doc.sessions.find( ( s ) => s.id === booking.session ) || null;
  },
  participantOf( doc , booking ) {
    return doc.calendar.participants.find( ( p ) => p.id === booking.participant ) || null;
  },
  // Its length in minutes: its own, else its session's, else an hour.
  length( doc , booking ) {
    if ( booking.minutes > 0 ) return booking.minutes;
    const session = this.sessionOf( doc , booking );
    return session && session.estimate.minutes > 0 ? session.estimate.minutes : 60;
  },
  span( doc , booking ) {
    const start = this.minutes( booking.start );
    return { start: start , end: start + this.length( doc , booking ) };
  },
  sorted( bookings ) {
    return bookings.slice().sort( ( a , b ) => ( a.date + a.start ).localeCompare( b.date + b.start ) );
  },
  // Its visit number: its own, else where it falls among the participant's
  // bookings that are not cancelled (the server counts the same way).
  visit( doc , booking ) {
    if ( booking.visit > 0 ) return booking.visit;
    const own = this.sorted( doc.calendar.bookings.filter( ( b ) => b.participant === booking.participant && b.status !== "cancelled" ) );
    const index = own.findIndex( ( b ) => b.id === booking.id );
    return index < 0 ? 0 : index + 1;
  },
  onDate( doc , date ) {
    return this.sorted( doc.calendar.bookings.filter( ( b ) => b.date === date ) );
  },
  // Bookings that are not cancelled and share scanner time with another.
  clashes( doc ) {
    const found = new Set();
    const live = doc.calendar.bookings.filter( ( b ) => b.status !== "cancelled" );
    const byDate = {};
    live.forEach( ( b ) => { ( byDate[ b.date ] = byDate[ b.date ] || [] ).push( b ); } );
    Object.values( byDate ).forEach( ( list ) => list.forEach( ( a , i ) => list.slice( i + 1 ).forEach( ( b ) => {
      const x = this.span( doc , a );
      const y = this.span( doc , b );
      if ( x.start < y.end && y.start < x.end ) {
        found.add( a.id );
        found.add( b.id );
      }
    } ) ) );
    return found;
  },
  // How many visits each participant should make: every session's count.
  planned( doc ) {
    return doc.sessions.reduce( ( sum , s ) => sum + s.count , 0 );
  },

  // -- the derived estimate (see the top of this file) ----------------------

  estimate( doc ) {
    doc.sessions.forEach( ( session ) => {
      let total = 0;
      const outline = Timing.items( doc , session ).map( ( item ) => {
        const seconds = item.seconds.mean;
        total += seconds;
        let name = "";
        let card = null;
        if ( item.auto ) name = I18n.get( "sessions.auto_break_row" );
        else if ( item.kind === "run" ) {
          name = item.run ? item.run.name || I18n.get( "runs.unnamed" ) : I18n.get( "sessions.missing_run" );
          card = item.run && item.run.card;
        } else {
          name = item.step.name || I18n.get( "sessions.kind_" + item.kind );
          card = item.step.card;
        }
        return { kind: item.kind , name: name , minutes: Math.round( seconds / 6 ) / 10 , card_label: card ? card.label : "" };
      } );
      session.estimate = { minutes: Math.ceil( total / 60 - 1e-9 ) , outline: outline };
    } );
    return doc;
  },

  // -- auto-fill --------------------------------------------------------------

  // The sessions each participant does, visit by visit: the Order screen's
  // list, or with none each session its count times, in the Sessions order.
  sequence( doc ) {
    const byId = new Map( doc.sessions.map( ( s ) => [ s.id , s ] ) );
    const order = ( doc.order || [] ).map( ( id ) => byId.get( id ) ).filter( Boolean );
    if ( order.length ) return order;
    return [].concat( ...doc.sessions.map( ( s ) => Array( s.count ).fill( s ) ) );
  },

  // Labels for the participants the budget asks for, made only for those
  // missing: sub-01, sub-02 ... (three digits from a hundred on).
  fillParticipants( doc ) {
    const list = doc.calendar.participants.slice();
    const want = doc.budget.participants;
    const width = want >= 100 ? 3 : 2;
    const taken = new Set( list.map( ( p ) => p.label ) );
    for ( let n = 1 ; list.length < want && n < 100000 ; n += 1 ) {
      const label = "sub-" + String( n ).padStart( width , "0" );
      if ( taken.has( label ) ) continue;
      taken.add( label );
      list.push( Schema.participant( label ) );
    }
    return list;
  },

  // A draft of the whole study: { participants, bookings, added, last,
  // unplaced } or { error }. replace drops planned bookings first; done and
  // cancelled ones always stay. Pure: the document is not changed.
  autofill( doc , options ) {
    const settings = options || {};
    const a = doc.calendar.autofill;
    if ( !a.start_date ) return { error: "days.autofill_no_start" };
    if ( !a.weekdays.length ) return { error: "days.autofill_no_weekdays" };
    if ( !a.slots.length ) return { error: "days.autofill_no_slots" };
    const participants = this.fillParticipants( doc );
    const keep = doc.calendar.bookings.filter( ( b ) => !settings.replace || b.status !== "planned" );
    const scratch = { sessions: doc.sessions , calendar: { participants: participants , bookings: keep.slice() } };
    const busy = {};    // date -> [ { start, end } ] of scanner time taken
    const perWeek = {}; // monday -> visits that week
    const take = ( b ) => {
      if ( b.status === "cancelled" ) return;
      ( busy[ b.date ] = busy[ b.date ] || [] ).push( this.span( scratch , b ) );
      perWeek[ this.monday( b.date ) ] = ( perWeek[ this.monday( b.date ) ] || 0 ) + 1;
    };
    keep.forEach( take );
    const cap = doc.budget.sessions_per_week;
    const sequence = this.sequence( doc );
    const added = [];
    let unplaced = 0;
    let last = "";
    participants.forEach( ( participant ) => {
      const own = keep.filter( ( b ) => b.participant === participant.id && b.status !== "cancelled" );
      const left = {};
      own.forEach( ( b ) => { left[ b.session ] = ( left[ b.session ] || 0 ) + 1; } );
      let after = own.reduce( ( max , b ) => ( b.date > max ? b.date : max ) , "" );
      sequence.forEach( ( session ) => {
        if ( left[ session.id ] > 0 ) {
          left[ session.id ] -= 1;
          return;
        }
        const length = session.estimate.minutes > 0 ? session.estimate.minutes : 60;
        let date = after ? this.addDays( after , a.min_gap_days ) : a.start_date;
        if ( date < a.start_date ) date = a.start_date;
        for ( let tries = 0 ; tries < 3660 ; tries += 1 , date = this.addDays( date , 1 ) ) {
          if ( !a.weekdays.includes( this.weekday( date ) ) ) continue;
          const taken = busy[ date ] || [];
          if ( a.per_day_max > 0 && taken.length >= a.per_day_max ) continue;
          if ( cap > 0 && ( perWeek[ this.monday( date ) ] || 0 ) >= cap ) continue;
          const slot = a.slots.find( ( time ) => {
            const start = this.minutes( time );
            return !taken.some( ( t ) => start < t.end && t.start < start + length );
          } );
          if ( !slot ) continue;
          const booking = Schema.booking( date , slot , participant.id , session.id );
          added.push( booking );
          scratch.calendar.bookings.push( booking );
          take( booking );
          after = date;
          if ( date > last ) last = date;
          return;
        }
        unplaced += 1;
      } );
    } );
    return { participants: participants , bookings: keep.concat( added ) , added: added.length , last: last , unplaced: unplaced };
  },

  // -- the screen ---------------------------------------------------------------

  // An address names a day by its date: /<experiment>/days/2026-12-08.
  items() {
    const dates = new Set( Doc.doc.calendar.bookings.map( ( b ) => b.date ) );
    if ( this.view === "day" && this.cursor ) dates.add( this.cursor );
    return Array.from( dates ).sort().map( ( d ) => ( { id: d , name: d } ) );
  },
  current() {
    return this.view === "day" && this.cursor ? { id: this.cursor } : null;
  },
  focus( id ) {
    if ( !/^\d{4}-\d{2}-\d{2}$/.test( id ) ) return;
    this.cursor = id;
    this.view = "day";
  },
  show( view , date ) {
    this.view = view;
    if ( date ) this.cursor = date;
    Designer.refresh();
    Designer.noteItem();
  },

  edit( label , fn , options ) {
    Doc.change( label , ( d ) => {
      // The first booking fixes the zone its times are in.
      if ( !d.calendar.timezone ) d.calendar.timezone = this.localZone();
      fn( d.calendar , d );
    } , options );
  },
  editBooking( id , label , fn ) {
    this.edit( label , ( c ) => {
      const b = c.bookings.find( ( x ) => x.id === id );
      if ( b ) fn( b , c );
    } );
  },
  localZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch ( error ) {
      return "UTC";
    }
  },

  render( root ) {
    const doc = Doc.doc;
    if ( !this.cursor ) this.cursor = this.today();
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "days.description" ) ) );
    root.appendChild( this.toolbar( doc ) );
    if ( this.view === "week" ) root.appendChild( this.week( doc ) );
    else if ( this.view === "day" ) root.appendChild( this.day( doc ) );
    else if ( this.view === "participants" ) root.appendChild( this.people( doc ) );
    else root.appendChild( this.month( doc ) );
    root.appendChild( this.settings( doc ) );
  },

  toolbar( doc ) {
    const bar = Dom.el( "div" , { class: "days-toolbar d-flex flex-wrap gap-2 align-items-center mb-3" } );
    const views = Dom.el( "div" , { class: "btn-group btn-group-sm" , attrs: { role: "group" } } );
    [ [ "month" , "calendar3" ] , [ "week" , "calendar-week" ] , [ "day" , "calendar-day" ] , [ "participants" , "people" ] ].forEach( ( [ view , icon ] ) => {
      views.appendChild( Ui.button( Ui.t( "days.view_" + view ) , icon , () => this.show( view ) , { variant: this.view === view ? "btn-primary" : "btn-outline-primary" } ) );
    } );
    bar.appendChild( views );
    if ( this.view !== "participants" ) {
      const step = ( n ) => {
        if ( this.view === "month" ) return this.addMonths( this.cursor , n );
        return this.addDays( this.cursor , this.view === "week" ? 7 * n : n );
      };
      bar.appendChild( Dom.el( "div" , { class: "btn-group btn-group-sm" , children: [
        Ui.icon( "chevron-left" , Ui.t( "days.previous" ) , () => this.show( this.view , step( -1 ) ) ),
        Ui.button( Ui.t( "days.today" ) , "" , () => this.show( this.view , this.today() ) , { small: true } ),
        Ui.icon( "chevron-right" , Ui.t( "days.next" ) , () => this.show( this.view , step( 1 ) ) ),
      ] } ) );
      bar.appendChild( Dom.el( "h3" , { class: "h6 mb-0" , text: this.title() } ) );
    }
    const right = Dom.el( "div" , { class: "ms-auto d-flex flex-wrap gap-2" } );
    right.appendChild( Ui.button( Ui.t( "days.add" ) , "plus-lg" , () => this.bookingDialog( null , this.view === "day" ? this.cursor : "" ) , { small: true , variant: "btn-outline-primary" , editOnly: true , disabled: !doc.sessions.length } ) );
    right.appendChild( Ui.button( Ui.t( "days.autofill" ) , "magic" , () => this.autofillDialog() , { small: true , editOnly: true , disabled: !doc.sessions.length } ) );
    if ( !Doc.shareCredential ) right.appendChild( Ui.button( Ui.t( "days.export" ) , "download" , () => this.exportIcs( "" ) , { small: true , disabled: !doc.calendar.bookings.length } ) );
    right.appendChild( Ui.button( Ui.t( "days.print" ) , "printer" , () => window.print() , { small: true } ) );
    bar.appendChild( right );
    return bar;
  },

  title() {
    if ( this.view === "month" ) return this.label( this.cursor , { weekday: undefined , day: undefined , month: "long" } );
    if ( this.view === "week" ) {
      const monday = this.monday( this.cursor );
      return Ui.t( "days.week_of" ).replace( "{date}" , this.label( monday , { weekday: undefined } ) );
    }
    return this.label( this.cursor , { weekday: "long" , month: "long" } );
  },

  // A booking as one short line: 09:00 · sub-01 · Baseline.
  chipText( doc , booking ) {
    const person = this.participantOf( doc , booking );
    const session = this.sessionOf( doc , booking );
    return booking.start + " · " + ( person ? person.label : Ui.t( "days.no_participant" ) ) + " · " + ( session ? session.name || Ui.t( "sessions.unnamed" ) : Ui.t( "days.no_session" ) );
  },
  // Sessions take the trial-type palette's colours by their place.
  colorOf( doc , booking ) {
    const index = doc.sessions.findIndex( ( s ) => s.id === booking.session );
    return index < 0 ? "var(--bs-secondary)" : Overview.color( index );
  },

  // A chip or block that can be dragged onto another day.
  draggable( node , booking ) {
    if ( Doc.readOnly ) return node;
    node.setAttribute( "draggable" , "true" );
    node.addEventListener( "dragstart" , ( event ) => {
      event.dataTransfer.setData( "text/x-booking" , booking.id );
      event.dataTransfer.effectAllowed = "move";
    } );
    return node;
  },
  dropTarget( node , date ) {
    if ( Doc.readOnly ) return node;
    node.addEventListener( "dragover" , ( event ) => {
      if ( !event.dataTransfer.types.includes( "text/x-booking" ) ) return;
      event.preventDefault();
      node.classList.add( "days-drop" );
    } );
    node.addEventListener( "dragleave" , () => node.classList.remove( "days-drop" ) );
    node.addEventListener( "drop" , ( event ) => {
      node.classList.remove( "days-drop" );
      const id = event.dataTransfer.getData( "text/x-booking" );
      if ( !id ) return;
      event.preventDefault();
      this.editBooking( id , Ui.t( "undo.booking_moved" ) , ( b ) => { b.date = date; } );
    } );
    return node;
  },

  chip( doc , booking , clashes ) {
    const chip = Dom.el( "button" , {
      class: "days-chip status-" + booking.status + ( clashes.has( booking.id ) ? " days-clash" : "" ) ,
      text: this.chipText( doc , booking ) ,
      attrs: { type: "button" , title: this.chipText( doc , booking ) },
      on: { click: ( event ) => {
        event.stopPropagation();
        this.show( "day" , booking.date );
      } },
    } );
    chip.style.setProperty( "--chip" , this.colorOf( doc , booking ) );
    return this.draggable( chip , booking );
  },

  month( doc ) {
    const clashes = this.clashes( doc );
    const first = this.cursor.slice( 0 , 8 ) + "01";
    const start = this.monday( first );
    const month = first.slice( 0 , 7 );
    const grid = Dom.el( "div" , { class: "days-month" } );
    for ( let d = 1 ; d <= 7 ; d += 1 ) {
      grid.appendChild( Dom.el( "div" , { class: "days-head small text-body-secondary" , text: this.label( this.addDays( "2024-01-01" , d - 1 ) , { weekday: "short" , day: undefined , month: undefined , year: undefined } ) } ) );
    }
    const today = this.today();
    for ( let i = 0 ; i < 42 ; i += 1 ) {
      const date = this.addDays( start , i );
      if ( i === 35 && date.slice( 0 , 7 ) !== month ) break;
      const cell = Dom.el( "div" , { class: "days-cell" + ( date.slice( 0 , 7 ) !== month ? " days-other" : "" ) + ( this.weekday( date ) > 5 ? " days-weekend" : "" ) + ( date === today ? " days-today" : "" ) } );
      const head = Dom.el( "div" , { class: "days-date" , children: [ Dom.el( "span" , { text: String( Number( date.slice( 8 ) ) ) } ) ] } );
      if ( doc.calendar.day_notes[ date ] ) head.appendChild( Dom.el( "i" , { class: "bi bi-sticky ms-1 text-body-secondary" , attrs: { title: doc.calendar.day_notes[ date ] } } ) );
      cell.appendChild( head );
      this.onDate( doc , date ).forEach( ( b ) => cell.appendChild( this.chip( doc , b , clashes ) ) );
      cell.addEventListener( "click" , () => this.show( "day" , date ) );
      grid.appendChild( this.dropTarget( cell , date ) );
    }
    return grid;
  },

  week( doc ) {
    const clashes = this.clashes( doc );
    const monday = this.monday( this.cursor );
    const dates = Array.from( { length: 7 } , ( _ , i ) => this.addDays( monday , i ) );
    const bookings = dates.flatMap( ( d ) => this.onDate( doc , d ) );
    let from = 8 * 60;
    let to = 18 * 60;
    bookings.forEach( ( b ) => {
      const s = this.span( doc , b );
      from = Math.min( from , Math.floor( s.start / 60 ) * 60 );
      to = Math.max( to , Math.ceil( s.end / 60 ) * 60 );
    } );
    to = Math.min( to , 24 * 60 );
    const scale = 0.9; // px a minute
    const wrap = Dom.el( "div" , { class: "days-week" } );
    const axis = Dom.el( "div" , { class: "days-axis" } );
    axis.appendChild( Dom.el( "div" , { class: "days-week-head" } ) );
    const axisBody = Dom.el( "div" , { class: "days-col-body" } );
    axisBody.style.height = ( ( to - from ) * scale ) + "px";
    for ( let m = from ; m < to ; m += 60 ) {
      const tick = Dom.el( "div" , { class: "days-tick small text-body-secondary" , text: this.clock( m ) } );
      tick.style.top = ( ( m - from ) * scale ) + "px";
      axisBody.appendChild( tick );
    }
    axis.appendChild( axisBody );
    wrap.appendChild( axis );
    const today = this.today();
    dates.forEach( ( date ) => {
      const col = Dom.el( "div" , { class: "days-col" + ( this.weekday( date ) > 5 ? " days-weekend" : "" ) + ( date === today ? " days-today" : "" ) } );
      const head = Dom.el( "button" , { class: "days-week-head btn btn-link btn-sm" , text: this.label( date , { year: undefined } ) , attrs: { type: "button" } , on: { click: () => this.show( "day" , date ) } } );
      col.appendChild( head );
      const body = Dom.el( "div" , { class: "days-col-body" } );
      body.style.height = ( ( to - from ) * scale ) + "px";
      for ( let m = from ; m < to ; m += 60 ) {
        const line = Dom.el( "div" , { class: "days-hour" } );
        line.style.top = ( ( m - from ) * scale ) + "px";
        body.appendChild( line );
      }
      this.onDate( doc , date ).forEach( ( b ) => {
        const s = this.span( doc , b );
        const block = this.chip( doc , b , clashes );
        block.classList.add( "days-block" );
        block.textContent = "";
        block.appendChild( Dom.el( "strong" , { text: b.start + "–" + this.clock( s.end ) } ) );
        block.appendChild( Dom.el( "div" , { text: this.chipText( doc , b ).split( " · " ).slice( 1 ).join( " · " ) } ) );
        block.style.top = ( ( s.start - from ) * scale ) + "px";
        block.style.height = Math.max( 18 , ( s.end - s.start ) * scale ) + "px";
        body.appendChild( block );
      } );
      col.appendChild( this.dropTarget( body , date ) );
      wrap.appendChild( col );
    } );
    return wrap;
  },

  // -- one day, in full ---------------------------------------------------------

  day( doc ) {
    const date = this.cursor;
    const box = Dom.el( "div" , { class: "days-day" } );
    const note = Ui.textarea( doc.calendar.day_notes[ date ] || "" , ( v ) => this.edit( Ui.t( "undo.day_note" ) , ( c ) => {
      if ( v.trim() ) c.day_notes[ date ] = v;
      else delete c.day_notes[ date ];
    } ) , { rows: 2 , key: "day.note" , placeholder: Ui.t( "days.note_placeholder" ) } );
    box.appendChild( Ui.field( "days.day_note" , note , { col: "mb-3" } ) );
    const bookings = this.onDate( doc , date );
    if ( !bookings.length ) {
      box.appendChild( Ui.empty( Ui.t( "days.day_empty" ) ) );
      return box;
    }
    const clashes = this.clashes( doc );
    bookings.forEach( ( b ) => box.appendChild( this.visitCard( doc , b , clashes ) ) );
    return box;
  },

  visitCard( doc , booking , clashes ) {
    const session = this.sessionOf( doc , booking );
    const person = this.participantOf( doc , booking );
    const span = this.span( doc , booking );
    const visit = this.visit( doc , booking );
    const title = booking.start + "–" + this.clock( span.end ) + " · " + ( person ? person.label : Ui.t( "days.no_participant" ) ) + " · " +
      ( session ? session.name || Ui.t( "sessions.unnamed" ) : Ui.t( "days.no_session" ) ) + ( visit ? " · " + Ui.t( "days.visit_n" ).replace( "{n}" , visit ) : "" );
    const status = Ui.select( booking.status , Schema.BOOKING_STATUSES.map( ( s ) => [ s , Ui.t( "days.status_" + s ) ] ) , ( v ) => this.editBooking( booking.id , Ui.t( "undo.booking_changed" ) , ( b ) => { b.status = v; } ) , { small: true , key: "bk." + booking.id + ".status" } );
    status.classList.add( "w-auto" );
    status.setAttribute( "aria-label" , Ui.t( "days.status" ) );
    const actions = [
      status,
      Ui.icon( "pencil" , Ui.t( "days.edit" ) , () => this.bookingDialog( booking ) , { editOnly: true } ),
      session && !Doc.shareCredential ? Ui.button( Ui.t( "days.launch" ) , "play-fill" , () => RunDialog.open( {
        title: ( person ? person.label + " · " : "" ) + ( session.name || Ui.t( "sessions.unnamed" ) ) , kind: "session",
        participant: person ? person.label : "" , visit: visit,
        build: ( options ) => Compile.sessionPlans( Doc.doc , { id: Doc.id } , session.id , options ),
      } ) , { small: true , variant: "btn-primary" } ) : null,
      Ui.icon( "trash" , Ui.t( "ui.delete" ) , () => this.edit( Ui.t( "undo.booking_deleted" ) , ( c ) => { c.bookings = c.bookings.filter( ( b ) => b.id !== booking.id ); } , { toast: true } ) , { variant: "btn-outline-danger" , editOnly: true } ),
    ];
    const parts = [];
    if ( clashes.has( booking.id ) ) parts.push( Dom.el( "div" , { class: "alert alert-danger py-1 px-2 small" , text: Ui.t( "days.clash" ) } ) );
    if ( booking.notes ) parts.push( Dom.el( "p" , { class: "small mb-2" , text: booking.notes } ) );
    if ( person && person.notes ) parts.push( Dom.el( "p" , { class: "small text-body-secondary mb-2" , text: person.label + ": " + person.notes } ) );
    if ( session && !Doc.shareCredential ) parts.push( Dom.el( "p" , { class: "small mb-2" , children: [ this.link( Ui.t( "days.open_session" ) , "sessions" , session.id ) ] } ) );
    parts.push( session ? this.timeline( doc , session , span.start ) : Ui.empty( Ui.t( "days.no_session_help" ) ) );
    const card = Ui.section( title , parts , { actions: actions , extra: "status-" + booking.status , fold: "days.visit." + booking.id } );
    card.querySelector( ".card-header" ).style.borderLeft = "6px solid " + this.colorOf( doc , booking );
    return card;
  },

  // A name that opens what it names on its own screen; plain text for a
  // share link, whose viewer has no design screens to open.
  link( text , screen , id , extra ) {
    if ( Doc.shareCredential || !id ) return Dom.el( "span" , { class: extra || "" , text: text } );
    return Dom.el( "a" , { class: extra || "" , text: text , attrs: { href: Nav.url( screen , id ) } } );
  },

  // A session's steps at the clock times they fall on, each with what it
  // plays and the scanner card it is acquired with. Each name links to the
  // run, trial type, session or scanner card it comes from.
  timeline( doc , session , start ) {
    const table = Dom.el( "table" , { class: "table table-sm align-top days-timeline mb-0" } );
    table.appendChild( Dom.el( "thead" , { children: [ Dom.el( "tr" , { children: [
      "days.col_time" , "days.col_kind" , "days.col_what" , "days.col_length" , "days.col_card" ,
    ].map( ( key ) => Dom.el( "th" , { class: "small fw-normal" , text: Ui.t( key ) } ) ) } ) ] } ) );
    const body = Dom.el( "tbody" );
    let clock = start * 60;
    Timing.items( doc , session ).forEach( ( item ) => {
      let what;
      let card = null;
      if ( item.auto ) what = Dom.el( "span" , { class: "fst-italic text-body-secondary" , text: Ui.t( "sessions.auto_break_row" ) } );
      else if ( item.kind === "run" ) {
        what = Dom.el( "div" );
        what.appendChild( item.run ? this.link( item.run.name || Ui.t( "runs.unnamed" ) , "runs" , item.run.id , "fw-semibold d-block" ) : Dom.el( "div" , { class: "fw-semibold" , text: Ui.t( "sessions.missing_run" ) } ) );
        if ( item.info ) {
          const line = Dom.el( "div" , { class: "small text-body-secondary" , text: Ui.t( "days.run_trials" ).replace( "{n}" , item.info.trials ).replace( "{blocks}" , item.run.blocks.length ) } );
          Object.keys( item.info.counts ).forEach( ( id , i ) => {
            line.appendChild( document.createTextNode( i ? " · " : " — " ) );
            line.appendChild( this.link( ( Timing.trialTypeById( doc , id ) || {} ).name || id , "trials" , id ) );
            line.appendChild( document.createTextNode( " ×" + item.info.counts[ id ] ) );
          } );
          what.appendChild( line );
        }
        card = item.run && item.run.card;
      } else {
        what = this.link( item.step.name || Ui.t( "sessions.kind_" + item.kind ) , "sessions" , session.id );
        card = item.step.card;
      }
      const length = item.seconds.max > item.seconds.min ? Timing.clock( item.seconds.mean ) + " (" + Timing.clock( item.seconds.min ) + "–" + Timing.clock( item.seconds.max ) + ")" : Timing.clock( item.seconds.mean );
      body.appendChild( Dom.el( "tr" , { class: "days-step-" + item.kind , children: [
        Dom.el( "td" , { class: "font-monospace" , text: this.clock( clock / 60 ) } ),
        Dom.el( "td" , { class: "small" , text: Ui.t( "sessions.kind_" + item.kind ) } ),
        Dom.el( "td" , { children: [ what ] } ),
        Dom.el( "td" , { class: "small text-nowrap" , text: length } ),
        Dom.el( "td" , { children: [ card ? this.cardHead( card ) : Dom.el( "span" , { class: "text-body-secondary" , text: "–" } ) ] } ),
      ] } ) );
      clock += item.seconds.mean;
    } );
    body.appendChild( Dom.el( "tr" , { children: [
      Dom.el( "td" , { class: "font-monospace fw-semibold" , text: this.clock( clock / 60 ) } ),
      Dom.el( "td" , { class: "small text-body-secondary" , attrs: { colspan: "4" } , text: Ui.t( "sessions.end" ) } ),
    ] } ) );
    table.appendChild( body );
    return Dom.el( "div" , { class: "table-responsive" , children: [ table ] } );
  },

  // A scanner card's headline numbers, beside the step that uses it. The
  // label opens the card in the library; one that has left the library says
  // so on hover, the headline being all the design kept of it.
  cardHead( snapshot ) {
    const a = Scanners.acquisition( snapshot );
    const facts = [ a.sequence , a.tr_ms ? "TR " + a.tr_ms + " ms" : "" , a.te_ms ? "TE " + a.te_ms + " ms" : "" , a.voxel ? a.voxel + " mm" : "" , a.slices ? a.slices + " sl" : "" , a.mb ? "MB " + a.mb : "" , a.flip ? a.flip + "°" : "" ].filter( Boolean ).join( " · " );
    const kept = Scanners.byId( snapshot.id );
    const label = this.link( snapshot.label , "scanners" , kept ? kept.id : "" , "fw-semibold d-block" );
    if ( !kept ) label.title = Ui.t( "days.card_gone" );
    return Dom.el( "div" , { children: [
      label,
      Dom.el( "div" , { class: "small text-body-secondary" , text: facts } ),
    ] } );
  },

  // -- booking a visit ----------------------------------------------------------

  async bookingDialog( booking , date ) {
    const doc = Doc.doc;
    if ( !doc.calendar.participants.length ) {
      const made = this.fillParticipants( doc );
      if ( made.length ) this.edit( Ui.t( "undo.participant_added" ) , ( c ) => { c.participants = made; } );
    }
    const people = Doc.doc.calendar.participants;
    const draft = booking ? Object.assign( {} , booking ) : Schema.booking( date || this.cursor || this.today() , ( Doc.doc.calendar.autofill.slots[ 0 ] || "09:00" ) , people.length ? people[ 0 ].id : "" , doc.sessions[ 0 ].id );
    const dateInput = Ui.input( "date" , draft.date , ( v ) => { draft.date = v; } );
    const startInput = Ui.input( "time" , draft.start , ( v ) => { draft.start = v; } );
    dateInput.disabled = false;
    startInput.disabled = false;
    const who = Ui.select( draft.participant , [ [ "" , Ui.t( "days.no_participant" ) ] ].concat( people.map( ( p ) => [ p.id , p.label || p.id ] ) ) , ( v ) => { draft.participant = v; } );
    const what = Ui.select( draft.session , doc.sessions.map( ( s ) => [ s.id , s.name || Ui.t( "sessions.unnamed" ) ] ) , ( v ) => { draft.session = v; } );
    const minutes = Ui.number( draft.minutes || "" , ( v ) => { draft.minutes = Math.max( 0 , Math.round( v ) ); } , { min: 0 , step: 5 , placeholder: Ui.t( "days.minutes_auto" ) } );
    const visit = Ui.number( draft.visit || "" , ( v ) => { draft.visit = Math.max( 0 , Math.round( v ) ); } , { min: 0 , step: 1 , placeholder: Ui.t( "days.visit_auto" ) } );
    const notes = Ui.text( draft.notes , ( v ) => { draft.notes = v; } );
    [ who , what , minutes , visit , notes ].forEach( ( c ) => { c.disabled = false; } );
    const body = Dom.el( "div" , { children: [
      Ui.row( [ Ui.field( "days.date" , dateInput , { col: "col-6" } ) , Ui.field( "days.start" , startInput , { col: "col-6" } ) ] ),
      Ui.row( [ Ui.field( "days.participant" , who , { col: "col-6" } ) , Ui.field( "days.session" , what , { col: "col-6" } ) ] , "mt-2" ),
      Ui.row( [ Ui.field( "days.minutes" , minutes , { col: "col-6" , help: Ui.t( "days.minutes_help" ) } ) , Ui.field( "days.visit" , visit , { col: "col-6" , help: Ui.t( "days.visit_help" ) } ) ] , "mt-2" ),
      Ui.row( [ Ui.field( "days.notes" , notes , { col: "col-12" } ) ] , "mt-2" ),
    ] } );
    const ok = await Ui.dialog( {
      title: Ui.t( booking ? "days.edit" : "days.add" ) , body: body,
      buttons: [ { text: Ui.t( "ui.cancel" ) , value: false } , { text: Ui.t( "ui.save" ) , variant: "btn-primary" , value: true , run: () => {
        // A field still focused has not fired its change yet.
        [ dateInput , startInput , minutes , visit , notes ].forEach( ( c ) => c.dispatchEvent( new Event( "change" ) ) );
        if ( !/^\d{4}-\d{2}-\d{2}$/.test( draft.date ) ) {
          Dom.toast( Ui.t( "days.date_needed" ) , "error" );
          return false;
        }
        return true;
      } } ],
    } );
    if ( !ok ) return;
    this.edit( Ui.t( booking ? "undo.booking_changed" : "undo.booking_added" ) , ( c ) => {
      const index = c.bookings.findIndex( ( b ) => b.id === draft.id );
      if ( index >= 0 ) c.bookings[ index ] = draft;
      else c.bookings.push( draft );
    } );
    this.show( "day" , draft.date );
  },

  async autofillDialog() {
    const doc = Doc.doc;
    const a = JSON.parse( JSON.stringify( doc.calendar.autofill ) );
    if ( !a.start_date ) a.start_date = this.addDays( this.monday( this.today() ) , 7 );
    let replace = false;
    const preview = Dom.el( "div" , { class: "alert alert-info small mt-3 mb-0" } );
    const draftDoc = () => Object.assign( {} , doc , { calendar: Object.assign( {} , doc.calendar , { autofill: a } ) } );
    const update = () => {
      const result = this.autofill( draftDoc() , { replace: replace } );
      if ( result.error ) {
        preview.className = "alert alert-warning small mt-3 mb-0";
        Dom.text( preview , Ui.t( result.error ) );
        return;
      }
      preview.className = "alert alert-info small mt-3 mb-0";
      const weeks = result.last ? Math.ceil( ( this.daysBetween( a.start_date , result.last ) + 1 ) / 7 ) : 0;
      let text = Ui.t( "days.autofill_preview" ).replace( "{n}" , result.added ).replace( "{people}" , result.participants.length ).replace( "{last}" , result.last ? this.label( result.last ) : "–" ).replace( "{weeks}" , weeks );
      if ( doc.budget.weeks_available > 0 && weeks > doc.budget.weeks_available ) text += " " + Ui.t( "days.autofill_over" ).replace( "{weeks}" , doc.budget.weeks_available );
      if ( result.unplaced ) text += " " + Ui.t( "days.autofill_unplaced" ).replace( "{n}" , result.unplaced );
      Dom.text( preview , text );
    };
    const start = Ui.input( "date" , a.start_date , ( v ) => { a.start_date = v; update(); } );
    const slots = Ui.text( a.slots.join( ", " ) , ( v ) => {
      a.slots = v.split( /[\s,]+/ ).map( ( t ) => t.trim() ).filter( ( t ) => /^\d{1,2}:\d{2}$/.test( t ) ).map( ( t ) => t.padStart( 5 , "0" ) ).sort();
      update();
    } , { placeholder: "09:00, 13:00" } );
    const gap = Ui.number( a.min_gap_days , ( v ) => { a.min_gap_days = Math.max( 0 , Math.round( v ) ); update(); } , { min: 0 , step: 1 } );
    const perDay = Ui.number( a.per_day_max , ( v ) => { a.per_day_max = Math.max( 0 , Math.round( v ) ); update(); } , { min: 0 , step: 1 } );
    [ start , slots , gap , perDay ].forEach( ( c ) => { c.disabled = false; } );
    const days = Dom.el( "div" , { class: "d-flex flex-wrap gap-2" } );
    for ( let d = 1 ; d <= 7 ; d += 1 ) {
      const check = Ui.check( a.weekdays.includes( d ) , this.label( this.addDays( "2024-01-01" , d - 1 ) , { weekday: "short" , day: undefined , month: undefined , year: undefined } ) , ( on ) => {
        a.weekdays = on ? a.weekdays.concat( d ).sort() : a.weekdays.filter( ( x ) => x !== d );
        update();
      } , { class: "form-check-inline me-0" } );
      check.querySelector( "input" ).disabled = false;
      days.appendChild( check );
    }
    const replaceBox = Ui.check( false , Ui.t( "days.autofill_replace" ) , ( on ) => { replace = on; update(); } );
    replaceBox.querySelector( "input" ).disabled = false;
    const body = Dom.el( "div" , { children: [
      Ui.muted( Ui.t( "days.autofill_help" ).replace( "{people}" , doc.budget.participants ).replace( "{visits}" , this.planned( doc ) ).replace( "{week}" , doc.budget.sessions_per_week || "∞" ) ),
      Ui.row( [ Ui.field( "days.autofill_start" , start , { col: "col-6" } ) , Ui.field( "days.autofill_slots" , slots , { col: "col-6" , help: Ui.t( "days.autofill_slots_help" ) } ) ] ),
      Dom.el( "div" , { class: "mt-2" , children: [ Dom.el( "div" , { class: "form-label small mb-1" , text: Ui.t( "days.autofill_weekdays" ) } ) , days ] } ),
      Ui.row( [ Ui.field( "days.autofill_gap" , gap , { col: "col-6" , help: Ui.t( "days.autofill_gap_help" ) } ) , Ui.field( "days.autofill_per_day" , perDay , { col: "col-6" , help: Ui.t( "days.autofill_per_day_help" ) } ) ] , "mt-2" ),
      Dom.el( "div" , { class: "mt-2" , children: [ replaceBox ] } ),
      preview,
    ] } );
    update();
    const ok = await Ui.dialog( {
      title: Ui.t( "days.autofill" ) , body: body , size: "modal-lg",
      buttons: [ { text: Ui.t( "ui.cancel" ) , value: false } , { text: Ui.t( "days.autofill_apply" ) , variant: "btn-primary" , value: true } ],
    } );
    if ( !ok ) return;
    const result = this.autofill( draftDoc() , { replace: replace } );
    if ( result.error ) {
      Dom.toast( Ui.t( result.error ) , "error" );
      return;
    }
    this.edit( Ui.t( "undo.autofill" ) , ( c ) => {
      c.autofill = a;
      c.participants = result.participants;
      c.bookings = result.bookings;
    } , { toast: true } );
    this.show( "month" , a.start_date );
  },

  // -- participants and their links ----------------------------------------------

  people( doc ) {
    const box = Dom.el( "div" );
    const planned = this.planned( doc );
    const today = this.today();
    const table = Dom.el( "table" , { class: "table table-sm align-middle" } );
    table.appendChild( Dom.el( "thead" , { children: [ Dom.el( "tr" , { children: [
      "days.participant" , "days.col_booked" , "days.col_done" , "days.col_next" , "days.notes" , "",
    ].map( ( key ) => Dom.el( "th" , { class: "small fw-normal" , text: key ? Ui.t( key ) : "" } ) ) } ) ] } ) );
    const body = Dom.el( "tbody" );
    doc.calendar.participants.forEach( ( p ) => {
      const own = this.sorted( doc.calendar.bookings.filter( ( b ) => b.participant === p.id && b.status !== "cancelled" ) );
      const done = own.filter( ( b ) => b.status === "done" ).length;
      const next = own.find( ( b ) => b.status === "planned" && b.date >= today );
      const label = Ui.text( p.label , ( v ) => this.edit( Ui.t( "undo.participant_changed" ) , ( c ) => {
        const x = c.participants.find( ( q ) => q.id === p.id );
        if ( x ) x.label = v.trim();
      } ) , { small: true , key: "par." + p.id + ".label" , maxlength: 64 } );
      const notes = Ui.text( p.notes , ( v ) => this.edit( Ui.t( "undo.participant_changed" ) , ( c ) => {
        const x = c.participants.find( ( q ) => q.id === p.id );
        if ( x ) x.notes = v;
      } ) , { small: true , key: "par." + p.id + ".notes" , placeholder: Ui.t( "days.participant_notes_placeholder" ) } );
      const tools = Dom.el( "div" , { class: "row-actions flex-nowrap" , children: [
        Ui.icon( "calendar-week" , Ui.t( "days.glance" ) , () => this.glance( doc , p ) ),
        Doc.shareCredential ? null : Ui.icon( "download" , Ui.t( "days.export_one" ) , () => this.exportIcs( p.id ) , { disabled: !own.length } ),
        Doc.readOnly ? null : Ui.icon( "broadcast" , Ui.t( "days.feed_make_one" ) , () => this.makeFeed( "participant" , p ) ),
        Ui.icon( "trash" , Ui.t( "ui.delete" ) , () => this.edit( Ui.t( "undo.participant_deleted" ) , ( c ) => { c.participants = c.participants.filter( ( q ) => q.id !== p.id ); } , { toast: true } ) , { variant: "btn-outline-danger" , editOnly: true } ),
      ].filter( Boolean ) } );
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { children: [ label ] } ),
        Dom.el( "td" , { class: "small" + ( own.length !== planned ? " text-warning-emphasis" : "" ) , text: own.length + " / " + planned } ),
        Dom.el( "td" , { class: "small" , text: String( done ) } ),
        Dom.el( "td" , { class: "small" , children: [ next ? Dom.el( "a" , { text: this.label( next.date ) + " " + next.start , attrs: { href: "#" } , on: { click: ( e ) => { e.preventDefault(); this.show( "day" , next.date ); } } } ) : Dom.el( "span" , { text: "–" } ) ] } ),
        Dom.el( "td" , { children: [ notes ] } ),
        Dom.el( "td" , { children: [ tools ] } ),
      ] } ) );
    } );
    table.appendChild( body );
    if ( doc.calendar.participants.length ) box.appendChild( Dom.el( "div" , { class: "table-responsive" , children: [ table ] } ) );
    else box.appendChild( Ui.empty( Ui.t( "days.no_participants" ) ) );
    box.appendChild( Dom.el( "div" , { class: "row-actions mt-2" , children: [
      Ui.button( Ui.t( "days.participant_add" ) , "person-plus" , () => this.edit( Ui.t( "undo.participant_added" ) , ( c ) => {
        const taken = new Set( c.participants.map( ( p ) => p.label ) );
        let n = c.participants.length + 1;
        while ( taken.has( "sub-" + String( n ).padStart( 2 , "0" ) ) ) n += 1;
        c.participants.push( Schema.participant( "sub-" + String( n ).padStart( 2 , "0" ) ) );
      } ) , { small: true , editOnly: true } ),
      Ui.button( Ui.t( "days.participant_fill" ).replace( "{n}" , doc.budget.participants ) , "people" , () => this.edit( Ui.t( "undo.participant_added" ) , ( c , d ) => { c.participants = this.fillParticipants( d ); } ) , { small: true , editOnly: true , disabled: doc.calendar.participants.length >= doc.budget.participants } ),
    ] } ) );
    return box;
  },

  // One participant's visits, a week to a row, ready to print and hand over.
  glance( doc , person ) {
    const own = this.sorted( doc.calendar.bookings.filter( ( b ) => b.participant === person.id && b.status !== "cancelled" ) );
    const body = Dom.el( "div" , { class: "days-glance" } );
    if ( doc.calendar.participant_title ) body.appendChild( Dom.el( "p" , { class: "fw-semibold mb-1" , text: doc.calendar.participant_title } ) );
    if ( doc.calendar.location ) body.appendChild( Dom.el( "p" , { class: "mb-2" , children: [ Dom.el( "i" , { class: "bi bi-geo-alt me-1" } ) , Dom.el( "span" , { text: doc.calendar.location } ) ] } ) );
    let week = "";
    let list = null;
    own.forEach( ( b ) => {
      const monday = this.monday( b.date );
      if ( monday !== week ) {
        week = monday;
        body.appendChild( Dom.el( "h3" , { class: "h6 mt-3 mb-1" , text: Ui.t( "days.week_of" ).replace( "{date}" , this.label( monday , { weekday: undefined } ) ) } ) );
        list = Dom.el( "ul" , { class: "list-unstyled mb-0" } );
        body.appendChild( list );
      }
      list.appendChild( Dom.el( "li" , { text: this.label( b.date , { year: undefined } ) + ", " + b.start + "–" + this.clock( this.span( doc , b ).end ) } ) );
    } );
    if ( !own.length ) body.appendChild( Ui.empty( Ui.t( "days.glance_empty" ) ) );
    if ( doc.calendar.participant_note ) body.appendChild( Dom.el( "p" , { class: "mt-3 mb-0 days-note" , text: doc.calendar.participant_note } ) );
    Ui.dialog( {
      title: person.label , body: body,
      buttons: [ { text: Ui.t( "days.print" ) , icon: "printer" , run: () => {
        document.body.classList.add( "days-printing" );
        window.print();
        document.body.classList.remove( "days-printing" );
        return false;
      } } , { text: Ui.t( "nav.close" ) , variant: "btn-primary" } ],
    } );
  },

  async exportIcs( participant ) {
    await Doc.flush();
    const query = participant ? "?participant=" + encodeURIComponent( participant ) : "";
    window.location.href = Api.experimentPath( Doc.id ) + "/calendar.ics" + query;
  },

  async loadFeeds() {
    if ( !Doc.isOpen() || Ui.readOnly() ) return;
    try {
      this.feeds = await Api.listCalendarFeeds( Doc.id );
    } catch ( error ) {
      this.feeds = [];
    }
    this.feedsFor = Doc.id;
    Designer.repaint( this.name );
  },

  async makeFeed( kind , person ) {
    try {
      await Doc.flush();
      const row = await Api.createCalendarFeed( Doc.id , kind , person ? person.id : "" , person ? person.label : Ui.t( "days.feed_study_label" ) );
      this.freshFeed = { kind: kind , who: person ? person.label : "" , row: row , reveal: true };
      this.feedsFor = "";
      Ui.setOpen( "days.settings" , true );
      this.show( this.view === "participants" ? "participants" : this.view );
    } catch ( error ) {
      Dom.toast( error.message , "error" );
    }
  },

  // The calendar's own settings: its zone, what participants are told, and
  // the live links.
  settings( doc ) {
    const c = doc.calendar;
    const zone = Ui.text( c.timezone , ( v ) => this.edit( Ui.t( "undo.calendar_changed" ) , ( x ) => { x.timezone = v.trim(); } ) , { key: "cal.zone" , placeholder: this.localZone() } );
    const parts = [
      Ui.row( [
        Ui.field( "days.timezone" , zone , { col: "col-md-4" , help: Ui.t( "days.timezone_help" ) } ),
        Ui.field( "days.location" , Ui.text( c.location , ( v ) => this.edit( Ui.t( "undo.calendar_changed" ) , ( x ) => { x.location = v; } ) , { key: "cal.location" } ) , { col: "col-md-8" } ),
      ] ),
      Ui.row( [
        Ui.field( "days.participant_title" , Ui.text( c.participant_title , ( v ) => this.edit( Ui.t( "undo.calendar_changed" ) , ( x ) => { x.participant_title = v; } ) , { key: "cal.ptitle" , placeholder: Ui.t( "days.participant_title_placeholder" ) } ) , { col: "col-md-4" } ),
        Ui.field( "days.participant_note" , Ui.textarea( c.participant_note , ( v ) => this.edit( Ui.t( "undo.calendar_changed" ) , ( x ) => { x.participant_note = v; } ) , { key: "cal.pnote" , rows: 2 , placeholder: Ui.t( "days.participant_note_placeholder" ) } ) , { col: "col-md-8" , help: Ui.t( "days.participant_note_help" ) } ),
      ] , "mt-1" ),
    ];
    // Feeds are made and revoked: not for a viewer or a view link.
    if ( !Ui.readOnly() ) parts.push( this.feedsPart( doc ) );
    return Ui.section( Ui.t( "days.settings" ) , parts , { fold: "days.settings" , extra: "mt-4 d-print-none" } );
  },

  feedsPart( doc ) {
    if ( this.feedsFor !== Doc.id ) {
      this.feedsFor = Doc.id;
      this.loadFeeds();
    }
    const box = Dom.el( "div" , { class: "mt-3" } );
    box.appendChild( Dom.el( "h4" , { class: "h6" , text: Ui.t( "days.feeds" ) } ) );
    box.appendChild( Ui.muted( Ui.t( "days.feeds_help" ) ) );
    box.appendChild( Ui.button( Ui.t( "days.feed_make_study" ) , "broadcast" , () => this.makeFeed( "study" , null ) , { small: true , variant: "btn-outline-primary" } ) );
    if ( this.freshFeed && this.freshFeed.row ) {
      const urls = this.freshFeed.row;
      const line = ( key , url ) => {
        const code = Dom.el( "code" , { text: url } );
        return Dom.el( "div" , { class: "link-box mt-1" , children: [ Dom.el( "span" , { class: "small me-2" , text: Ui.t( key ) } ) , code , Ui.button( Ui.t( "ui.copy" ) , "clipboard" , () => Dom.copy( code ) , { small: true } ) ] } );
      };
      const alert = Dom.el( "div" , { class: "alert alert-info mt-3" , children: [
        Dom.el( "p" , { class: "mb-2" , text: Ui.t( "days.feed_once" ).replace( "{who}" , this.freshFeed.who || Ui.t( "days.feed_study_label" ) ) } ),
        urls.webcal_url ? line( "days.feed_subscribe" , urls.webcal_url ) : null,
        urls.ics_url ? line( "days.feed_ics" , urls.ics_url ) : null,
        urls.page_url ? line( "days.feed_page" , urls.page_url ) : null,
      ].filter( Boolean ) } );
      box.appendChild( alert );
      // Made from the Participants table, the link lands far below it.
      if ( this.freshFeed.reveal ) {
        this.freshFeed.reveal = false;
        window.setTimeout( () => Dom.reveal( alert , "center" ) , 0 );
      }
    }
    const live = this.feeds.filter( ( f ) => !f.revoked );
    if ( live.length ) {
      const people = new Map( doc.calendar.participants.map( ( p ) => [ p.id , p.label ] ) );
      const table = Dom.el( "table" , { class: "table table-sm align-middle mt-3" } );
      const body = Dom.el( "tbody" );
      live.forEach( ( feed ) => body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { text: feed.kind === "participant" ? people.get( feed.participant ) || feed.label || "?" : Ui.t( "days.feed_study_label" ) } ),
        Dom.el( "td" , { class: "small text-body-secondary" , text: feed.label || "" } ),
        Dom.el( "td" , { class: "small text-body-secondary" , text: feed.created_at ? new Date( feed.created_at ).toLocaleDateString() : "" } ),
        Dom.el( "td" , { children: [ Ui.button( Ui.t( "days.feed_revoke" ) , "x-octagon" , async () => {
          if ( !window.confirm( Ui.t( "days.feed_revoke_confirm" ) ) ) return;
          try {
            await Api.revokeCalendarFeed( Doc.id , feed.id );
            await this.loadFeeds();
          } catch ( error ) {
            Dom.toast( error.message , "error" );
          }
        } , { small: true , variant: "btn-outline-danger" } ) ] } ),
      ] } ) ) );
      table.appendChild( body );
      box.appendChild( table );
    }
    return box;
  },
};
