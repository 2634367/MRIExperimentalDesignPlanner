// Sounds: turning a file into the one format that is stored, and playing
// what a run plan's "sounds" list says.
//
// Whatever the browser can decode (MP3, M4A, WAV, ...) becomes a 16-bit PCM
// WAV at 48 kHz before it is uploaded (app/core/sounds.py takes nothing
// else), so this player and PsychoPy play the same samples.
//
// A tone, and any sound cut off by the end of its screen, is faded over FADE
// seconds at that edge, as the runner does (runner/fmri_runner/sound.py): a
// waveform stopped dead makes a click.
const Sounds = {
  RATE: 48000,
  FADE: 0.005,
  FILE: /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aiff?)$/i,
  context: null,
  buffers: {},   // media id -> AudioBuffer
  current: null, // what a preview button is playing

  isFile( file ) {
    return /^audio\//.test( file.type || "" ) || this.FILE.test( file.name || "" );
  },

  // Browsers only let sound start from a click, so this is made on first use.
  audio() {
    if ( !this.context ) this.context = new AudioContext( { sampleRate: this.RATE } );
    if ( this.context.state === "suspended" ) this.context.resume();
    return this.context;
  },

  // -- converting ---------------------------------------------------------------

  async toWav( file ) {
    let buffer;
    try {
      // Decoding in a context resamples to that context's rate.
      buffer = await new OfflineAudioContext( 2 , 1 , this.RATE ).decodeAudioData( await file.arrayBuffer() );
    } catch ( error ) {
      throw new Error( I18n.get( "media.sound_unreadable" ) );
    }
    if ( buffer.numberOfChannels > 2 ) {
      const mix = new OfflineAudioContext( 2 , buffer.length , this.RATE );
      const source = mix.createBufferSource();
      source.buffer = buffer;
      source.connect( mix.destination );
      source.start();
      buffer = await mix.startRendering();
    }
    const channels = Array.from( { length: buffer.numberOfChannels } , ( _ , c ) => buffer.getChannelData( c ) );
    return new Blob( [ this.encode( channels ) ] , { type: "audio/wav" } );
  },

  // Channels of -1..1 samples as a WAV file's bytes.
  encode( channels ) {
    const count = channels.length;
    const frames = channels[ 0 ].length;
    const size = frames * count * 2;
    const view = new DataView( new ArrayBuffer( 44 + size ) );
    const word = ( at , text ) => { for ( let i = 0; i < 4; i += 1 ) view.setUint8( at + i , text.charCodeAt( i ) ); };
    word( 0 , "RIFF" );
    view.setUint32( 4 , 36 + size , true );
    word( 8 , "WAVE" );
    word( 12 , "fmt " );
    view.setUint32( 16 , 16 , true );
    view.setUint16( 20 , 1 , true );
    view.setUint16( 22 , count , true );
    view.setUint32( 24 , this.RATE , true );
    view.setUint32( 28 , this.RATE * count * 2 , true );
    view.setUint16( 32 , count * 2 , true );
    view.setUint16( 34 , 16 , true );
    word( 36 , "data" );
    view.setUint32( 40 , size , true );
    let at = 44;
    for ( let i = 0; i < frames; i += 1 ) {
      for ( let c = 0; c < count; c += 1 ) {
        view.setInt16( at , Math.round( Math.max( -1 , Math.min( 1 , channels[ c ][ i ] ) ) * 32767 ) , true );
        at += 2;
      }
    }
    return view.buffer;
  },

  // -- playing ------------------------------------------------------------------

  // Every file these sounds need, decoded and ready. Rejects if one cannot be.
  async load( sounds , mediaUrl ) {
    const missing = Array.from( new Set( sounds.filter( ( s ) => s.kind === "file" && !this.buffers[ s.media ] ).map( ( s ) => s.media ) ) );
    await Promise.all( missing.map( async ( id ) => {
      const response = await fetch( mediaUrl( id ) , { credentials: "same-origin" } );
      if ( !response.ok ) throw new Error( response.statusText );
      this.buffers[ id ] = await new OfflineAudioContext( 2 , 1 , this.RATE ).decodeAudioData( await response.arrayBuffer() );
    } ) );
  },

  // Start loaded sounds together, `wait` seconds from now. limit: when their
  // screen ends (0: they play out). Returns { stop , seconds }.
  start( sounds , limit , wait ) {
    const audio = this.audio();
    const at = audio.currentTime + ( wait || 0 );
    const nodes = [];
    let longest = 0;
    sounds.forEach( ( sound ) => {
      const buffer = sound.kind === "file" ? this.buffers[ sound.media ] : null;
      if ( sound.kind === "file" && !buffer ) return;
      const whole = buffer ? buffer.duration : sound.seconds;
      const seconds = limit > 0 ? Math.min( whole , limit ) : whole;
      const fade = Math.min( this.FADE , seconds / 2 );
      const gain = audio.createGain();
      const node = buffer ? audio.createBufferSource() : audio.createOscillator();
      if ( buffer ) node.buffer = buffer;
      else node.frequency.value = sound.frequency;
      gain.gain.setValueAtTime( buffer ? sound.volume : 0 , at );
      if ( !buffer ) gain.gain.linearRampToValueAtTime( sound.volume , at + fade );
      if ( !buffer || seconds < whole ) {
        gain.gain.setValueAtTime( sound.volume , at + seconds - fade );
        gain.gain.linearRampToValueAtTime( 0 , at + seconds );
      }
      node.connect( gain ).connect( audio.destination );
      node.start( at );
      node.stop( at + seconds );
      nodes.push( { node , gain } );
      longest = Math.max( longest , seconds );
    } );
    return {
      seconds: longest,
      stop: () => nodes.forEach( ( { node , gain } ) => {
        const now = audio.currentTime;
        gain.gain.cancelScheduledValues( now );
        gain.gain.setTargetAtTime( 0 , now , this.FADE / 3 );
        try { node.stop( now + this.FADE * 2 ); } catch ( error ) { /* already over */ }
      } ),
    };
  },

  // -- the designer's play buttons ----------------------------------------------

  hush() {
    if ( this.current ) this.current.stop();
    this.current = null;
  },

  async preview( sounds ) {
    this.hush();
    if ( !sounds.length ) return;
    this.audio();
    try {
      await this.load( sounds , ( id ) => Doc.mediaUrl( id ) );
      this.hush();
      this.current = this.start( sounds , 0 , 0 );
    } catch ( error ) {
      Dom.toast( I18n.get( "media.sound_failed" ) , "error" );
    }
  },

  // get() says what to play when it is pressed.
  button( get ) {
    const button = Ui.icon( "volume-up" , Ui.t( "media.play_sound" ) , () => this.preview( get() ) );
    button.disabled = false;
    return button;
  },

  entry( entry ) {
    return [ { kind: "file" , media: entry.id , volume: 1 , label: entry.name } ];
  },

  length( seconds ) {
    return ( Math.round( seconds * 100 ) / 100 ) + " s";
  },
};
