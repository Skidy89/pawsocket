/*eslint-disable block-scoped-var, id-length, no-control-regex, no-magic-numbers, no-mixed-operators, no-prototype-builtins, no-redeclare, no-shadow, no-var, sort-vars, default-case, jsdoc/require-param*/
import Long from "long";
import $protobuf from "protobufjs/minimal.js";

$protobuf.util.Long = Long;
$protobuf.configure();

// Common aliases
const $Reader = $protobuf.Reader, $Writer = $protobuf.Writer, $util = $protobuf.util;
const $Object = $util.global.Object, $undefined = $util.global.undefined, $Error = $util.global.Error, $RangeError = $util.global.RangeError, $TypeError = $util.global.TypeError, $String = $util.global.String, $Array = $util.global.Array, $Boolean = $util.global.Boolean, $parseInt = $util.global.parseInt, $Number = $util.global.Number, $BigInt = $util.global.BigInt;

// Exported root namespace
const $root = $protobuf.roots["AuthProto"] || ($protobuf.roots["AuthProto"] = {});

export const authproto = $root.authproto = (() => {

    /**
     * Namespace authproto.
     * @exports authproto
     * @namespace
     */
    const authproto = {};

    authproto.KeyPair = (function() {

        /**
         * Properties of a KeyPair.
         * @typedef {Object} authproto.KeyPair.$Properties
         * @property {Uint8Array} pubKey KeyPair pubKey
         * @property {Uint8Array} privKey KeyPair privKey
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of a KeyPair.
         * @memberof authproto
         * @interface IKeyPair
         * @augments authproto.KeyPair.$Properties
         * @deprecated Use authproto.KeyPair.$Properties instead.
         */

        /**
         * Shape of a KeyPair.
         * @typedef {authproto.KeyPair.$Properties} authproto.KeyPair.$Shape
         */

        /**
         * Constructs a new KeyPair.
         * @memberof authproto
         * @classdesc Represents a KeyPair.
         * @constructor
         * @param {authproto.KeyPair.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const KeyPair = function (properties) {
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * KeyPair pubKey.
         * @member {Uint8Array} pubKey
         * @memberof authproto.KeyPair
         * @instance
         */
        KeyPair.prototype.pubKey = $util.newBuffer([]);

        /**
         * KeyPair privKey.
         * @member {Uint8Array} privKey
         * @memberof authproto.KeyPair
         * @instance
         */
        KeyPair.prototype.privKey = $util.newBuffer([]);

        /**
         * Creates a new KeyPair instance using the specified properties.
         * @function create
         * @memberof authproto.KeyPair
         * @static
         * @param {authproto.KeyPair.$Properties=} [properties] Properties to set
         * @returns {authproto.KeyPair} KeyPair instance
         * @type {{
         *   (properties: authproto.KeyPair.$Shape): authproto.KeyPair & authproto.KeyPair.$Shape;
         *   (properties?: authproto.KeyPair.$Properties): authproto.KeyPair;
         * }}
         */
        KeyPair.create = function(properties) {
            return new KeyPair(properties);
        };

        /**
         * Encodes the specified KeyPair message. Does not implicitly {@link authproto.KeyPair.verify|verify} messages.
         * @function encode
         * @memberof authproto.KeyPair
         * @static
         * @param {authproto.KeyPair.$Properties} message KeyPair message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        KeyPair.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            writer.uint32(/* id 1, wireType 2 =*/10).bytes(message.pubKey);
            writer.uint32(/* id 2, wireType 2 =*/18).bytes(message.privKey);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes a KeyPair message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.KeyPair
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.KeyPair & authproto.KeyPair.$Shape} KeyPair
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        KeyPair.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.KeyPair();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.pubKey = reader.bytes();
                        continue;
                    }
                case 2: {
                        if (wireType !== 2)
                            break;
                        message.privKey = reader.bytes();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            if (!$Object.hasOwnProperty.call(message, "pubKey"))
                throw $util.ProtocolError("missing required 'pubKey'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "privKey"))
                throw $util.ProtocolError("missing required 'privKey'", { instance: message });
            return message;
        };

        /**
         * Creates a KeyPair message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.KeyPair
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.KeyPair} KeyPair
         */
        KeyPair.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.KeyPair)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.KeyPair: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.KeyPair();
            if (object.pubKey != null)
                if (typeof object.pubKey === "string")
                    $util.base64.decode(object.pubKey, message.pubKey = $util.newBuffer($util.base64.length(object.pubKey)), 0);
                else if (object.pubKey.length >= 0)
                    message.pubKey = object.pubKey;
            if (object.privKey != null)
                if (typeof object.privKey === "string")
                    $util.base64.decode(object.privKey, message.privKey = $util.newBuffer($util.base64.length(object.privKey)), 0);
                else if (object.privKey.length >= 0)
                    message.privKey = object.privKey;
            return message;
        };

        /**
         * Creates a plain object from a KeyPair message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.KeyPair
         * @static
         * @param {authproto.KeyPair} message KeyPair
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        KeyPair.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.defaults) {
                if (options.bytes === $String)
                    object.pubKey = "";
                else {
                    object.pubKey = [];
                    if (options.bytes !== $Array)
                        object.pubKey = $util.newBuffer(object.pubKey);
                }
                if (options.bytes === $String)
                    object.privKey = "";
                else {
                    object.privKey = [];
                    if (options.bytes !== $Array)
                        object.privKey = $util.newBuffer(object.privKey);
                }
            }
            if (message.pubKey != null && $Object.hasOwnProperty.call(message, "pubKey"))
                object.pubKey = options.bytes === $String ? $util.base64.encode(message.pubKey, 0, message.pubKey.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.pubKey) : message.pubKey;
            if (message.privKey != null && $Object.hasOwnProperty.call(message, "privKey"))
                object.privKey = options.bytes === $String ? $util.base64.encode(message.privKey, 0, message.privKey.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.privKey) : message.privKey;
            return object;
        };

        /**
         * Converts this KeyPair to JSON.
         * @function toJSON
         * @memberof authproto.KeyPair
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        KeyPair.prototype.toJSON = function() {
            return KeyPair.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for KeyPair
         * @function getTypeUrl
         * @memberof authproto.KeyPair
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        KeyPair.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.KeyPair";
        };

        return KeyPair;
    })();

    authproto.SignedPreKey = (function() {

        /**
         * Properties of a SignedPreKey.
         * @typedef {Object} authproto.SignedPreKey.$Properties
         * @property {authproto.KeyPair.$Properties} keyPair SignedPreKey keyPair
         * @property {Uint8Array} signature SignedPreKey signature
         * @property {number} keyId SignedPreKey keyId
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of a SignedPreKey.
         * @memberof authproto
         * @interface ISignedPreKey
         * @augments authproto.SignedPreKey.$Properties
         * @deprecated Use authproto.SignedPreKey.$Properties instead.
         */

        /**
         * Shape of a SignedPreKey.
         * @typedef {authproto.SignedPreKey.$Properties} authproto.SignedPreKey.$Shape
         */

        /**
         * Constructs a new SignedPreKey.
         * @memberof authproto
         * @classdesc Represents a SignedPreKey.
         * @constructor
         * @param {authproto.SignedPreKey.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const SignedPreKey = function (properties) {
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * SignedPreKey keyPair.
         * @member {authproto.KeyPair.$Properties} keyPair
         * @memberof authproto.SignedPreKey
         * @instance
         */
        SignedPreKey.prototype.keyPair = null;

        /**
         * SignedPreKey signature.
         * @member {Uint8Array} signature
         * @memberof authproto.SignedPreKey
         * @instance
         */
        SignedPreKey.prototype.signature = $util.newBuffer([]);

        /**
         * SignedPreKey keyId.
         * @member {number} keyId
         * @memberof authproto.SignedPreKey
         * @instance
         */
        SignedPreKey.prototype.keyId = 0;

        /**
         * Creates a new SignedPreKey instance using the specified properties.
         * @function create
         * @memberof authproto.SignedPreKey
         * @static
         * @param {authproto.SignedPreKey.$Properties=} [properties] Properties to set
         * @returns {authproto.SignedPreKey} SignedPreKey instance
         * @type {{
         *   (properties: authproto.SignedPreKey.$Shape): authproto.SignedPreKey & authproto.SignedPreKey.$Shape;
         *   (properties?: authproto.SignedPreKey.$Properties): authproto.SignedPreKey;
         * }}
         */
        SignedPreKey.create = function(properties) {
            return new SignedPreKey(properties);
        };

        /**
         * Encodes the specified SignedPreKey message. Does not implicitly {@link authproto.SignedPreKey.verify|verify} messages.
         * @function encode
         * @memberof authproto.SignedPreKey
         * @static
         * @param {authproto.SignedPreKey.$Properties} message SignedPreKey message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        SignedPreKey.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            $root.authproto.KeyPair.encode(message.keyPair, writer.uint32(/* id 1, wireType 2 =*/10).fork(), _depth + 1).ldelim();
            writer.uint32(/* id 2, wireType 2 =*/18).bytes(message.signature);
            writer.uint32(/* id 3, wireType 0 =*/24).uint32(message.keyId);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes a SignedPreKey message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.SignedPreKey
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.SignedPreKey & authproto.SignedPreKey.$Shape} SignedPreKey
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        SignedPreKey.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.SignedPreKey();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.keyPair = $root.authproto.KeyPair.decode(reader, reader.size(), $undefined, _depth + 1, message.keyPair);
                        continue;
                    }
                case 2: {
                        if (wireType !== 2)
                            break;
                        message.signature = reader.bytes();
                        continue;
                    }
                case 3: {
                        if (wireType !== 0)
                            break;
                        message.keyId = reader.uint32();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            if (!$Object.hasOwnProperty.call(message, "keyPair"))
                throw $util.ProtocolError("missing required 'keyPair'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "signature"))
                throw $util.ProtocolError("missing required 'signature'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "keyId"))
                throw $util.ProtocolError("missing required 'keyId'", { instance: message });
            return message;
        };

        /**
         * Creates a SignedPreKey message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.SignedPreKey
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.SignedPreKey} SignedPreKey
         */
        SignedPreKey.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.SignedPreKey)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.SignedPreKey: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.SignedPreKey();
            if (object.keyPair != null) {
                if (!$util.isObject(object.keyPair))
                    throw $TypeError(".authproto.SignedPreKey.keyPair: object expected");
                message.keyPair = $root.authproto.KeyPair.fromObject(object.keyPair, _depth + 1);
            }
            if (object.signature != null)
                if (typeof object.signature === "string")
                    $util.base64.decode(object.signature, message.signature = $util.newBuffer($util.base64.length(object.signature)), 0);
                else if (object.signature.length >= 0)
                    message.signature = object.signature;
            if (object.keyId != null)
                message.keyId = object.keyId >>> 0;
            return message;
        };

        /**
         * Creates a plain object from a SignedPreKey message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.SignedPreKey
         * @static
         * @param {authproto.SignedPreKey} message SignedPreKey
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        SignedPreKey.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.defaults) {
                object.keyPair = null;
                if (options.bytes === $String)
                    object.signature = "";
                else {
                    object.signature = [];
                    if (options.bytes !== $Array)
                        object.signature = $util.newBuffer(object.signature);
                }
                object.keyId = 0;
            }
            if (message.keyPair != null && $Object.hasOwnProperty.call(message, "keyPair"))
                object.keyPair = $root.authproto.KeyPair.toObject(message.keyPair, options, _depth + 1);
            if (message.signature != null && $Object.hasOwnProperty.call(message, "signature"))
                object.signature = options.bytes === $String ? $util.base64.encode(message.signature, 0, message.signature.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.signature) : message.signature;
            if (message.keyId != null && $Object.hasOwnProperty.call(message, "keyId"))
                object.keyId = message.keyId;
            return object;
        };

        /**
         * Converts this SignedPreKey to JSON.
         * @function toJSON
         * @memberof authproto.SignedPreKey
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        SignedPreKey.prototype.toJSON = function() {
            return SignedPreKey.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for SignedPreKey
         * @function getTypeUrl
         * @memberof authproto.SignedPreKey
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        SignedPreKey.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.SignedPreKey";
        };

        return SignedPreKey;
    })();

    authproto.SignalIdentity = (function() {

        /**
         * Properties of a SignalIdentity.
         * @typedef {Object} authproto.SignalIdentity.$Properties
         * @property {string} name SignalIdentity name
         * @property {number} deviceId SignalIdentity deviceId
         * @property {Uint8Array} identifierKey SignalIdentity identifierKey
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of a SignalIdentity.
         * @memberof authproto
         * @interface ISignalIdentity
         * @augments authproto.SignalIdentity.$Properties
         * @deprecated Use authproto.SignalIdentity.$Properties instead.
         */

        /**
         * Shape of a SignalIdentity.
         * @typedef {authproto.SignalIdentity.$Properties} authproto.SignalIdentity.$Shape
         */

        /**
         * Constructs a new SignalIdentity.
         * @memberof authproto
         * @classdesc Represents a SignalIdentity.
         * @constructor
         * @param {authproto.SignalIdentity.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const SignalIdentity = function (properties) {
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * SignalIdentity name.
         * @member {string} name
         * @memberof authproto.SignalIdentity
         * @instance
         */
        SignalIdentity.prototype.name = "";

        /**
         * SignalIdentity deviceId.
         * @member {number} deviceId
         * @memberof authproto.SignalIdentity
         * @instance
         */
        SignalIdentity.prototype.deviceId = 0;

        /**
         * SignalIdentity identifierKey.
         * @member {Uint8Array} identifierKey
         * @memberof authproto.SignalIdentity
         * @instance
         */
        SignalIdentity.prototype.identifierKey = $util.newBuffer([]);

        /**
         * Creates a new SignalIdentity instance using the specified properties.
         * @function create
         * @memberof authproto.SignalIdentity
         * @static
         * @param {authproto.SignalIdentity.$Properties=} [properties] Properties to set
         * @returns {authproto.SignalIdentity} SignalIdentity instance
         * @type {{
         *   (properties: authproto.SignalIdentity.$Shape): authproto.SignalIdentity & authproto.SignalIdentity.$Shape;
         *   (properties?: authproto.SignalIdentity.$Properties): authproto.SignalIdentity;
         * }}
         */
        SignalIdentity.create = function(properties) {
            return new SignalIdentity(properties);
        };

        /**
         * Encodes the specified SignalIdentity message. Does not implicitly {@link authproto.SignalIdentity.verify|verify} messages.
         * @function encode
         * @memberof authproto.SignalIdentity
         * @static
         * @param {authproto.SignalIdentity.$Properties} message SignalIdentity message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        SignalIdentity.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.name);
            writer.uint32(/* id 2, wireType 0 =*/16).uint32(message.deviceId);
            writer.uint32(/* id 3, wireType 2 =*/26).bytes(message.identifierKey);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes a SignalIdentity message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.SignalIdentity
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.SignalIdentity & authproto.SignalIdentity.$Shape} SignalIdentity
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        SignalIdentity.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.SignalIdentity();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.name = reader.string();
                        continue;
                    }
                case 2: {
                        if (wireType !== 0)
                            break;
                        message.deviceId = reader.uint32();
                        continue;
                    }
                case 3: {
                        if (wireType !== 2)
                            break;
                        message.identifierKey = reader.bytes();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            if (!$Object.hasOwnProperty.call(message, "name"))
                throw $util.ProtocolError("missing required 'name'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "deviceId"))
                throw $util.ProtocolError("missing required 'deviceId'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "identifierKey"))
                throw $util.ProtocolError("missing required 'identifierKey'", { instance: message });
            return message;
        };

        /**
         * Creates a SignalIdentity message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.SignalIdentity
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.SignalIdentity} SignalIdentity
         */
        SignalIdentity.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.SignalIdentity)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.SignalIdentity: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.SignalIdentity();
            if (object.name != null)
                message.name = $String(object.name);
            if (object.deviceId != null)
                message.deviceId = object.deviceId >>> 0;
            if (object.identifierKey != null)
                if (typeof object.identifierKey === "string")
                    $util.base64.decode(object.identifierKey, message.identifierKey = $util.newBuffer($util.base64.length(object.identifierKey)), 0);
                else if (object.identifierKey.length >= 0)
                    message.identifierKey = object.identifierKey;
            return message;
        };

        /**
         * Creates a plain object from a SignalIdentity message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.SignalIdentity
         * @static
         * @param {authproto.SignalIdentity} message SignalIdentity
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        SignalIdentity.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.defaults) {
                object.name = "";
                object.deviceId = 0;
                if (options.bytes === $String)
                    object.identifierKey = "";
                else {
                    object.identifierKey = [];
                    if (options.bytes !== $Array)
                        object.identifierKey = $util.newBuffer(object.identifierKey);
                }
            }
            if (message.name != null && $Object.hasOwnProperty.call(message, "name"))
                object.name = message.name;
            if (message.deviceId != null && $Object.hasOwnProperty.call(message, "deviceId"))
                object.deviceId = message.deviceId;
            if (message.identifierKey != null && $Object.hasOwnProperty.call(message, "identifierKey"))
                object.identifierKey = options.bytes === $String ? $util.base64.encode(message.identifierKey, 0, message.identifierKey.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.identifierKey) : message.identifierKey;
            return object;
        };

        /**
         * Converts this SignalIdentity to JSON.
         * @function toJSON
         * @memberof authproto.SignalIdentity
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        SignalIdentity.prototype.toJSON = function() {
            return SignalIdentity.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for SignalIdentity
         * @function getTypeUrl
         * @memberof authproto.SignalIdentity
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        SignalIdentity.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.SignalIdentity";
        };

        return SignalIdentity;
    })();

    authproto.Account = (function() {

        /**
         * Properties of an Account.
         * @typedef {Object} authproto.Account.$Properties
         * @property {Uint8Array|null} [details] Account details
         * @property {Uint8Array|null} [accountSignatureKey] Account accountSignatureKey
         * @property {Uint8Array|null} [accountSignature] Account accountSignature
         * @property {Uint8Array|null} [deviceSignature] Account deviceSignature
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of an Account.
         * @memberof authproto
         * @interface IAccount
         * @augments authproto.Account.$Properties
         * @deprecated Use authproto.Account.$Properties instead.
         */

        /**
         * Shape of an Account.
         * @typedef {authproto.Account.$Properties} authproto.Account.$Shape
         */

        /**
         * Constructs a new Account.
         * @memberof authproto
         * @classdesc Represents an Account.
         * @constructor
         * @param {authproto.Account.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const Account = function (properties) {
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * Account details.
         * @member {Uint8Array} details
         * @memberof authproto.Account
         * @instance
         */
        Account.prototype.details = $util.newBuffer([]);

        /**
         * Account accountSignatureKey.
         * @member {Uint8Array} accountSignatureKey
         * @memberof authproto.Account
         * @instance
         */
        Account.prototype.accountSignatureKey = $util.newBuffer([]);

        /**
         * Account accountSignature.
         * @member {Uint8Array} accountSignature
         * @memberof authproto.Account
         * @instance
         */
        Account.prototype.accountSignature = $util.newBuffer([]);

        /**
         * Account deviceSignature.
         * @member {Uint8Array} deviceSignature
         * @memberof authproto.Account
         * @instance
         */
        Account.prototype.deviceSignature = $util.newBuffer([]);

        /**
         * Creates a new Account instance using the specified properties.
         * @function create
         * @memberof authproto.Account
         * @static
         * @param {authproto.Account.$Properties=} [properties] Properties to set
         * @returns {authproto.Account} Account instance
         * @type {{
         *   (properties: authproto.Account.$Shape): authproto.Account & authproto.Account.$Shape;
         *   (properties?: authproto.Account.$Properties): authproto.Account;
         * }}
         */
        Account.create = function(properties) {
            return new Account(properties);
        };

        /**
         * Encodes the specified Account message. Does not implicitly {@link authproto.Account.verify|verify} messages.
         * @function encode
         * @memberof authproto.Account
         * @static
         * @param {authproto.Account.$Properties} message Account message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        Account.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            if (message.details != null && $Object.hasOwnProperty.call(message, "details"))
                writer.uint32(/* id 1, wireType 2 =*/10).bytes(message.details);
            if (message.accountSignatureKey != null && $Object.hasOwnProperty.call(message, "accountSignatureKey"))
                writer.uint32(/* id 2, wireType 2 =*/18).bytes(message.accountSignatureKey);
            if (message.accountSignature != null && $Object.hasOwnProperty.call(message, "accountSignature"))
                writer.uint32(/* id 3, wireType 2 =*/26).bytes(message.accountSignature);
            if (message.deviceSignature != null && $Object.hasOwnProperty.call(message, "deviceSignature"))
                writer.uint32(/* id 4, wireType 2 =*/34).bytes(message.deviceSignature);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes an Account message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.Account
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.Account & authproto.Account.$Shape} Account
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        Account.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.Account();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.details = reader.bytes();
                        continue;
                    }
                case 2: {
                        if (wireType !== 2)
                            break;
                        message.accountSignatureKey = reader.bytes();
                        continue;
                    }
                case 3: {
                        if (wireType !== 2)
                            break;
                        message.accountSignature = reader.bytes();
                        continue;
                    }
                case 4: {
                        if (wireType !== 2)
                            break;
                        message.deviceSignature = reader.bytes();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            return message;
        };

        /**
         * Creates an Account message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.Account
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.Account} Account
         */
        Account.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.Account)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.Account: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.Account();
            if (object.details != null)
                if (typeof object.details === "string")
                    $util.base64.decode(object.details, message.details = $util.newBuffer($util.base64.length(object.details)), 0);
                else if (object.details.length >= 0)
                    message.details = object.details;
            if (object.accountSignatureKey != null)
                if (typeof object.accountSignatureKey === "string")
                    $util.base64.decode(object.accountSignatureKey, message.accountSignatureKey = $util.newBuffer($util.base64.length(object.accountSignatureKey)), 0);
                else if (object.accountSignatureKey.length >= 0)
                    message.accountSignatureKey = object.accountSignatureKey;
            if (object.accountSignature != null)
                if (typeof object.accountSignature === "string")
                    $util.base64.decode(object.accountSignature, message.accountSignature = $util.newBuffer($util.base64.length(object.accountSignature)), 0);
                else if (object.accountSignature.length >= 0)
                    message.accountSignature = object.accountSignature;
            if (object.deviceSignature != null)
                if (typeof object.deviceSignature === "string")
                    $util.base64.decode(object.deviceSignature, message.deviceSignature = $util.newBuffer($util.base64.length(object.deviceSignature)), 0);
                else if (object.deviceSignature.length >= 0)
                    message.deviceSignature = object.deviceSignature;
            return message;
        };

        /**
         * Creates a plain object from an Account message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.Account
         * @static
         * @param {authproto.Account} message Account
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        Account.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.defaults) {
                if (options.bytes === $String)
                    object.details = "";
                else {
                    object.details = [];
                    if (options.bytes !== $Array)
                        object.details = $util.newBuffer(object.details);
                }
                if (options.bytes === $String)
                    object.accountSignatureKey = "";
                else {
                    object.accountSignatureKey = [];
                    if (options.bytes !== $Array)
                        object.accountSignatureKey = $util.newBuffer(object.accountSignatureKey);
                }
                if (options.bytes === $String)
                    object.accountSignature = "";
                else {
                    object.accountSignature = [];
                    if (options.bytes !== $Array)
                        object.accountSignature = $util.newBuffer(object.accountSignature);
                }
                if (options.bytes === $String)
                    object.deviceSignature = "";
                else {
                    object.deviceSignature = [];
                    if (options.bytes !== $Array)
                        object.deviceSignature = $util.newBuffer(object.deviceSignature);
                }
            }
            if (message.details != null && $Object.hasOwnProperty.call(message, "details"))
                object.details = options.bytes === $String ? $util.base64.encode(message.details, 0, message.details.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.details) : message.details;
            if (message.accountSignatureKey != null && $Object.hasOwnProperty.call(message, "accountSignatureKey"))
                object.accountSignatureKey = options.bytes === $String ? $util.base64.encode(message.accountSignatureKey, 0, message.accountSignatureKey.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.accountSignatureKey) : message.accountSignatureKey;
            if (message.accountSignature != null && $Object.hasOwnProperty.call(message, "accountSignature"))
                object.accountSignature = options.bytes === $String ? $util.base64.encode(message.accountSignature, 0, message.accountSignature.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.accountSignature) : message.accountSignature;
            if (message.deviceSignature != null && $Object.hasOwnProperty.call(message, "deviceSignature"))
                object.deviceSignature = options.bytes === $String ? $util.base64.encode(message.deviceSignature, 0, message.deviceSignature.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.deviceSignature) : message.deviceSignature;
            return object;
        };

        /**
         * Converts this Account to JSON.
         * @function toJSON
         * @memberof authproto.Account
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        Account.prototype.toJSON = function() {
            return Account.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for Account
         * @function getTypeUrl
         * @memberof authproto.Account
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        Account.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.Account";
        };

        return Account;
    })();

    authproto.Me = (function() {

        /**
         * Properties of a Me.
         * @typedef {Object} authproto.Me.$Properties
         * @property {string} id Me id
         * @property {string|null} [name] Me name
         * @property {string|null} [lid] Me lid
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of a Me.
         * @memberof authproto
         * @interface IMe
         * @augments authproto.Me.$Properties
         * @deprecated Use authproto.Me.$Properties instead.
         */

        /**
         * Shape of a Me.
         * @typedef {authproto.Me.$Properties} authproto.Me.$Shape
         */

        /**
         * Constructs a new Me.
         * @memberof authproto
         * @classdesc Represents a Me.
         * @constructor
         * @param {authproto.Me.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const Me = function (properties) {
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * Me id.
         * @member {string} id
         * @memberof authproto.Me
         * @instance
         */
        Me.prototype.id = "";

        /**
         * Me name.
         * @member {string} name
         * @memberof authproto.Me
         * @instance
         */
        Me.prototype.name = "";

        /**
         * Me lid.
         * @member {string} lid
         * @memberof authproto.Me
         * @instance
         */
        Me.prototype.lid = "";

        /**
         * Creates a new Me instance using the specified properties.
         * @function create
         * @memberof authproto.Me
         * @static
         * @param {authproto.Me.$Properties=} [properties] Properties to set
         * @returns {authproto.Me} Me instance
         * @type {{
         *   (properties: authproto.Me.$Shape): authproto.Me & authproto.Me.$Shape;
         *   (properties?: authproto.Me.$Properties): authproto.Me;
         * }}
         */
        Me.create = function(properties) {
            return new Me(properties);
        };

        /**
         * Encodes the specified Me message. Does not implicitly {@link authproto.Me.verify|verify} messages.
         * @function encode
         * @memberof authproto.Me
         * @static
         * @param {authproto.Me.$Properties} message Me message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        Me.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            writer.uint32(/* id 1, wireType 2 =*/10).string(message.id);
            if (message.name != null && $Object.hasOwnProperty.call(message, "name"))
                writer.uint32(/* id 2, wireType 2 =*/18).string(message.name);
            if (message.lid != null && $Object.hasOwnProperty.call(message, "lid"))
                writer.uint32(/* id 3, wireType 2 =*/26).string(message.lid);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes a Me message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.Me
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.Me & authproto.Me.$Shape} Me
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        Me.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.Me();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.id = reader.string();
                        continue;
                    }
                case 2: {
                        if (wireType !== 2)
                            break;
                        message.name = reader.string();
                        continue;
                    }
                case 3: {
                        if (wireType !== 2)
                            break;
                        message.lid = reader.string();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            if (!$Object.hasOwnProperty.call(message, "id"))
                throw $util.ProtocolError("missing required 'id'", { instance: message });
            return message;
        };

        /**
         * Creates a Me message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.Me
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.Me} Me
         */
        Me.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.Me)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.Me: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.Me();
            if (object.id != null)
                message.id = $String(object.id);
            if (object.name != null)
                message.name = $String(object.name);
            if (object.lid != null)
                message.lid = $String(object.lid);
            return message;
        };

        /**
         * Creates a plain object from a Me message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.Me
         * @static
         * @param {authproto.Me} message Me
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        Me.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.defaults) {
                object.id = "";
                object.name = "";
                object.lid = "";
            }
            if (message.id != null && $Object.hasOwnProperty.call(message, "id"))
                object.id = message.id;
            if (message.name != null && $Object.hasOwnProperty.call(message, "name"))
                object.name = message.name;
            if (message.lid != null && $Object.hasOwnProperty.call(message, "lid"))
                object.lid = message.lid;
            return object;
        };

        /**
         * Converts this Me to JSON.
         * @function toJSON
         * @memberof authproto.Me
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        Me.prototype.toJSON = function() {
            return Me.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for Me
         * @function getTypeUrl
         * @memberof authproto.Me
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        Me.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.Me";
        };

        return Me;
    })();

    authproto.Creds = (function() {

        /**
         * Properties of a Creds.
         * @typedef {Object} authproto.Creds.$Properties
         * @property {authproto.KeyPair.$Properties} noiseKey Creds noiseKey
         * @property {authproto.KeyPair.$Properties} signedIdentityKey Creds signedIdentityKey
         * @property {authproto.SignedPreKey.$Properties} signedPreKey Creds signedPreKey
         * @property {number} registrationId Creds registrationId
         * @property {string} advSecretKey Creds advSecretKey
         * @property {boolean|null} [registered] Creds registered
         * @property {string|null} [platform] Creds platform
         * @property {Array.<authproto.SignalIdentity.$Properties>|null} [signalIdentities] Creds signalIdentities
         * @property {authproto.Account.$Properties|null} [account] Creds account
         * @property {authproto.Me.$Properties|null} [me] Creds me
         * @property {Uint8Array|null} [routingInfo] Creds routingInfo
         * @property {number|Long|null} [lastAccountSyncTimestamp] Creds lastAccountSyncTimestamp
         * @property {number|null} [nextPreKeyId] Creds nextPreKeyId
         * @property {number|null} [firstUnuploadedPreKeyId] Creds firstUnuploadedPreKeyId
         * @property {string|null} [dnsDomain] Creds dnsDomain
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */

        /**
         * Properties of a Creds.
         * @memberof authproto
         * @interface ICreds
         * @augments authproto.Creds.$Properties
         * @deprecated Use authproto.Creds.$Properties instead.
         */

        /**
         * Shape of a Creds.
         * @typedef {authproto.Creds.$Properties} authproto.Creds.$Shape
         */

        /**
         * Constructs a new Creds.
         * @memberof authproto
         * @classdesc Represents a Creds.
         * @constructor
         * @param {authproto.Creds.$Properties=} [properties] Properties to set
         * @property {Array.<Uint8Array>} [$unknowns] Unknown fields preserved while decoding when enabled
         */
        const Creds = function (properties) {
            this.signalIdentities = [];
            if (properties)
                for (let keys = $Object.keys(properties), i = 0; i < keys.length; ++i)
                    if (properties[keys[i]] != null && keys[i] !== "__proto__")
                        this[keys[i]] = properties[keys[i]];
        };

        /**
         * Creds noiseKey.
         * @member {authproto.KeyPair.$Properties} noiseKey
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.noiseKey = null;

        /**
         * Creds signedIdentityKey.
         * @member {authproto.KeyPair.$Properties} signedIdentityKey
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.signedIdentityKey = null;

        /**
         * Creds signedPreKey.
         * @member {authproto.SignedPreKey.$Properties} signedPreKey
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.signedPreKey = null;

        /**
         * Creds registrationId.
         * @member {number} registrationId
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.registrationId = 0;

        /**
         * Creds advSecretKey.
         * @member {string} advSecretKey
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.advSecretKey = "";

        /**
         * Creds registered.
         * @member {boolean} registered
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.registered = false;

        /**
         * Creds platform.
         * @member {string} platform
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.platform = "";

        /**
         * Creds signalIdentities.
         * @member {Array.<authproto.SignalIdentity.$Properties>} signalIdentities
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.signalIdentities = $util.emptyArray;

        /**
         * Creds account.
         * @member {authproto.Account.$Properties|null|undefined} account
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.account = null;

        /**
         * Creds me.
         * @member {authproto.Me.$Properties|null|undefined} me
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.me = null;

        /**
         * Creds routingInfo.
         * @member {Uint8Array} routingInfo
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.routingInfo = $util.newBuffer([]);

        /**
         * Creds lastAccountSyncTimestamp.
         * @member {number|Long} lastAccountSyncTimestamp
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.lastAccountSyncTimestamp = $util.Long ? $util.Long.fromBits(0,0,true) : 0;

        /**
         * Creds nextPreKeyId.
         * @member {number} nextPreKeyId
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.nextPreKeyId = 0;

        /**
         * Creds firstUnuploadedPreKeyId.
         * @member {number} firstUnuploadedPreKeyId
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.firstUnuploadedPreKeyId = 0;

        /**
         * Creds dnsDomain.
         * @member {string} dnsDomain
         * @memberof authproto.Creds
         * @instance
         */
        Creds.prototype.dnsDomain = "";

        /**
         * Creates a new Creds instance using the specified properties.
         * @function create
         * @memberof authproto.Creds
         * @static
         * @param {authproto.Creds.$Properties=} [properties] Properties to set
         * @returns {authproto.Creds} Creds instance
         * @type {{
         *   (properties: authproto.Creds.$Shape): authproto.Creds & authproto.Creds.$Shape;
         *   (properties?: authproto.Creds.$Properties): authproto.Creds;
         * }}
         */
        Creds.create = function(properties) {
            return new Creds(properties);
        };

        /**
         * Encodes the specified Creds message. Does not implicitly {@link authproto.Creds.verify|verify} messages.
         * @function encode
         * @memberof authproto.Creds
         * @static
         * @param {authproto.Creds.$Properties} message Creds message or plain object to encode
         * @param {$protobuf.Writer} [writer] Writer to encode to
         * @returns {$protobuf.Writer} Writer
         */
        Creds.encode = function (message, writer, _depth) {
            if (!writer)
                writer = $Writer.create();
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            $root.authproto.KeyPair.encode(message.noiseKey, writer.uint32(/* id 1, wireType 2 =*/10).fork(), _depth + 1).ldelim();
            $root.authproto.KeyPair.encode(message.signedIdentityKey, writer.uint32(/* id 2, wireType 2 =*/18).fork(), _depth + 1).ldelim();
            $root.authproto.SignedPreKey.encode(message.signedPreKey, writer.uint32(/* id 3, wireType 2 =*/26).fork(), _depth + 1).ldelim();
            writer.uint32(/* id 4, wireType 0 =*/32).uint32(message.registrationId);
            writer.uint32(/* id 5, wireType 2 =*/42).string(message.advSecretKey);
            if (message.registered != null && $Object.hasOwnProperty.call(message, "registered"))
                writer.uint32(/* id 6, wireType 0 =*/48).bool(message.registered);
            if (message.platform != null && $Object.hasOwnProperty.call(message, "platform"))
                writer.uint32(/* id 7, wireType 2 =*/58).string(message.platform);
            if (message.signalIdentities != null && message.signalIdentities.length)
                for (let i = 0; i < message.signalIdentities.length; ++i)
                    $root.authproto.SignalIdentity.encode(message.signalIdentities[i], writer.uint32(/* id 8, wireType 2 =*/66).fork(), _depth + 1).ldelim();
            if (message.account != null && $Object.hasOwnProperty.call(message, "account"))
                $root.authproto.Account.encode(message.account, writer.uint32(/* id 9, wireType 2 =*/74).fork(), _depth + 1).ldelim();
            if (message.me != null && $Object.hasOwnProperty.call(message, "me"))
                $root.authproto.Me.encode(message.me, writer.uint32(/* id 10, wireType 2 =*/82).fork(), _depth + 1).ldelim();
            if (message.routingInfo != null && $Object.hasOwnProperty.call(message, "routingInfo"))
                writer.uint32(/* id 11, wireType 2 =*/90).bytes(message.routingInfo);
            if (message.lastAccountSyncTimestamp != null && $Object.hasOwnProperty.call(message, "lastAccountSyncTimestamp"))
                writer.uint32(/* id 12, wireType 0 =*/96).uint64(message.lastAccountSyncTimestamp);
            if (message.nextPreKeyId != null && $Object.hasOwnProperty.call(message, "nextPreKeyId"))
                writer.uint32(/* id 13, wireType 0 =*/104).uint32(message.nextPreKeyId);
            if (message.firstUnuploadedPreKeyId != null && $Object.hasOwnProperty.call(message, "firstUnuploadedPreKeyId"))
                writer.uint32(/* id 14, wireType 0 =*/112).uint32(message.firstUnuploadedPreKeyId);
            if (message.dnsDomain != null && $Object.hasOwnProperty.call(message, "dnsDomain"))
                writer.uint32(/* id 15, wireType 2 =*/122).string(message.dnsDomain);
            if (message.$unknowns != null && $Object.hasOwnProperty.call(message, "$unknowns"))
                for (let i = 0; i < message.$unknowns.length; ++i)
                    writer.raw(message.$unknowns[i]);
            return writer;
        };

        /**
         * Decodes a Creds message from the specified reader or buffer.
         * @function decode
         * @memberof authproto.Creds
         * @static
         * @param {$protobuf.Reader|Uint8Array} reader Reader or buffer to decode from
         * @param {number} [length] Message length if known beforehand
         * @returns {authproto.Creds & authproto.Creds.$Shape} Creds
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        Creds.decode = function (reader, length, _end, _depth, _target) {
            if (!(reader instanceof $Reader))
                reader = $Reader.create(reader);
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $Reader.recursionLimit)
                throw $Error("max depth exceeded");
            let end, message;
            if (length === $undefined)
                end = reader.len;
            else {
                end = reader.pos + length;
                if (end > reader.len)
                    throw $RangeError("index out of range");
                length = reader.len;
                reader.len = end;
            }
            message = _target || new $root.authproto.Creds();
            while (reader.pos < end) {
                let start = reader.pos;
                let tag = reader.tag();
                if (tag === _end) {
                    _end = $undefined;
                    break;
                }
                let wireType = tag & 7;
                switch (tag >>>= 3) {
                case 1: {
                        if (wireType !== 2)
                            break;
                        message.noiseKey = $root.authproto.KeyPair.decode(reader, reader.size(), $undefined, _depth + 1, message.noiseKey);
                        continue;
                    }
                case 2: {
                        if (wireType !== 2)
                            break;
                        message.signedIdentityKey = $root.authproto.KeyPair.decode(reader, reader.size(), $undefined, _depth + 1, message.signedIdentityKey);
                        continue;
                    }
                case 3: {
                        if (wireType !== 2)
                            break;
                        message.signedPreKey = $root.authproto.SignedPreKey.decode(reader, reader.size(), $undefined, _depth + 1, message.signedPreKey);
                        continue;
                    }
                case 4: {
                        if (wireType !== 0)
                            break;
                        message.registrationId = reader.uint32();
                        continue;
                    }
                case 5: {
                        if (wireType !== 2)
                            break;
                        message.advSecretKey = reader.string();
                        continue;
                    }
                case 6: {
                        if (wireType !== 0)
                            break;
                        message.registered = reader.bool();
                        continue;
                    }
                case 7: {
                        if (wireType !== 2)
                            break;
                        message.platform = reader.string();
                        continue;
                    }
                case 8: {
                        if (wireType !== 2)
                            break;
                        if (!(message.signalIdentities && message.signalIdentities.length))
                            message.signalIdentities = [];
                        message.signalIdentities.push($root.authproto.SignalIdentity.decode(reader, reader.size(), $undefined, _depth + 1));
                        continue;
                    }
                case 9: {
                        if (wireType !== 2)
                            break;
                        message.account = $root.authproto.Account.decode(reader, reader.size(), $undefined, _depth + 1, message.account);
                        continue;
                    }
                case 10: {
                        if (wireType !== 2)
                            break;
                        message.me = $root.authproto.Me.decode(reader, reader.size(), $undefined, _depth + 1, message.me);
                        continue;
                    }
                case 11: {
                        if (wireType !== 2)
                            break;
                        message.routingInfo = reader.bytes();
                        continue;
                    }
                case 12: {
                        if (wireType !== 0)
                            break;
                        message.lastAccountSyncTimestamp = reader.uint64();
                        continue;
                    }
                case 13: {
                        if (wireType !== 0)
                            break;
                        message.nextPreKeyId = reader.uint32();
                        continue;
                    }
                case 14: {
                        if (wireType !== 0)
                            break;
                        message.firstUnuploadedPreKeyId = reader.uint32();
                        continue;
                    }
                case 15: {
                        if (wireType !== 2)
                            break;
                        message.dnsDomain = reader.string();
                        continue;
                    }
                }
                reader.skipType(wireType, _depth, tag);
                if (!reader.discardUnknown) {
                    $util.makeProp(message, "$unknowns", false);
                    (message.$unknowns || (message.$unknowns = [])).push(reader.raw(start, reader.pos));
                }
            }
            if (length !== $undefined) {
                if (reader.pos !== end)
                    throw $RangeError("index out of range");
                reader.len = length;
            }
            if (_end !== $undefined)
                throw $Error("missing end group");
            if (!$Object.hasOwnProperty.call(message, "noiseKey"))
                throw $util.ProtocolError("missing required 'noiseKey'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "signedIdentityKey"))
                throw $util.ProtocolError("missing required 'signedIdentityKey'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "signedPreKey"))
                throw $util.ProtocolError("missing required 'signedPreKey'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "registrationId"))
                throw $util.ProtocolError("missing required 'registrationId'", { instance: message });
            if (!$Object.hasOwnProperty.call(message, "advSecretKey"))
                throw $util.ProtocolError("missing required 'advSecretKey'", { instance: message });
            return message;
        };

        /**
         * Creates a Creds message from a plain object. Also converts values to their respective internal types.
         * @function fromObject
         * @memberof authproto.Creds
         * @static
         * @param {Object.<string,*>} object Plain object
         * @returns {authproto.Creds} Creds
         */
        Creds.fromObject = function (object, _depth) {
            if (object instanceof $root.authproto.Creds)
                return object;
            if (!$util.isObject(object))
                throw $TypeError(".authproto.Creds: object expected");
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let message = new $root.authproto.Creds();
            if (object.noiseKey != null) {
                if (!$util.isObject(object.noiseKey))
                    throw $TypeError(".authproto.Creds.noiseKey: object expected");
                message.noiseKey = $root.authproto.KeyPair.fromObject(object.noiseKey, _depth + 1);
            }
            if (object.signedIdentityKey != null) {
                if (!$util.isObject(object.signedIdentityKey))
                    throw $TypeError(".authproto.Creds.signedIdentityKey: object expected");
                message.signedIdentityKey = $root.authproto.KeyPair.fromObject(object.signedIdentityKey, _depth + 1);
            }
            if (object.signedPreKey != null) {
                if (!$util.isObject(object.signedPreKey))
                    throw $TypeError(".authproto.Creds.signedPreKey: object expected");
                message.signedPreKey = $root.authproto.SignedPreKey.fromObject(object.signedPreKey, _depth + 1);
            }
            if (object.registrationId != null)
                message.registrationId = object.registrationId >>> 0;
            if (object.advSecretKey != null)
                message.advSecretKey = $String(object.advSecretKey);
            if (object.registered != null)
                message.registered = $Boolean(object.registered);
            if (object.platform != null)
                message.platform = $String(object.platform);
            if (object.signalIdentities) {
                if (!$Array.isArray(object.signalIdentities))
                    throw $TypeError(".authproto.Creds.signalIdentities: array expected");
                message.signalIdentities = $Array(object.signalIdentities.length);
                for (let i = 0; i < object.signalIdentities.length; ++i) {
                    if (!$util.isObject(object.signalIdentities[i]))
                        throw $TypeError(".authproto.Creds.signalIdentities: object expected");
                    message.signalIdentities[i] = $root.authproto.SignalIdentity.fromObject(object.signalIdentities[i], _depth + 1);
                }
            }
            if (object.account != null) {
                if (!$util.isObject(object.account))
                    throw $TypeError(".authproto.Creds.account: object expected");
                message.account = $root.authproto.Account.fromObject(object.account, _depth + 1);
            }
            if (object.me != null) {
                if (!$util.isObject(object.me))
                    throw $TypeError(".authproto.Creds.me: object expected");
                message.me = $root.authproto.Me.fromObject(object.me, _depth + 1);
            }
            if (object.routingInfo != null)
                if (typeof object.routingInfo === "string")
                    $util.base64.decode(object.routingInfo, message.routingInfo = $util.newBuffer($util.base64.length(object.routingInfo)), 0);
                else if (object.routingInfo.length >= 0)
                    message.routingInfo = object.routingInfo;
            if (object.lastAccountSyncTimestamp != null)
                if ($util.Long)
                    message.lastAccountSyncTimestamp = $util.Long.fromValue(object.lastAccountSyncTimestamp, true);
                else if (typeof object.lastAccountSyncTimestamp === "string")
                    message.lastAccountSyncTimestamp = $parseInt(object.lastAccountSyncTimestamp, 10);
                else if (typeof object.lastAccountSyncTimestamp === "number")
                    message.lastAccountSyncTimestamp = object.lastAccountSyncTimestamp;
                else if (typeof object.lastAccountSyncTimestamp === "object")
                    message.lastAccountSyncTimestamp = new $util.LongBits(object.lastAccountSyncTimestamp.low >>> 0, object.lastAccountSyncTimestamp.high >>> 0).toNumber(true);
            if (object.nextPreKeyId != null)
                message.nextPreKeyId = object.nextPreKeyId >>> 0;
            if (object.firstUnuploadedPreKeyId != null)
                message.firstUnuploadedPreKeyId = object.firstUnuploadedPreKeyId >>> 0;
            if (object.dnsDomain != null)
                message.dnsDomain = $String(object.dnsDomain);
            return message;
        };

        /**
         * Creates a plain object from a Creds message. Also converts values to other types if specified.
         * @function toObject
         * @memberof authproto.Creds
         * @static
         * @param {authproto.Creds} message Creds
         * @param {$protobuf.IConversionOptions} [options] Conversion options
         * @returns {Object.<string,*>} Plain object
         */
        Creds.toObject = function (message, options, _depth) {
            if (!options)
                options = {};
            if (_depth === $undefined)
                _depth = 0;
            if (_depth > $util.recursionLimit)
                throw $Error("max depth exceeded");
            let object = {};
            if (options.arrays || options.defaults)
                object.signalIdentities = [];
            if (options.defaults) {
                object.noiseKey = null;
                object.signedIdentityKey = null;
                object.signedPreKey = null;
                object.registrationId = 0;
                object.advSecretKey = "";
                object.registered = false;
                object.platform = "";
                object.account = null;
                object.me = null;
                if (options.bytes === $String)
                    object.routingInfo = "";
                else {
                    object.routingInfo = [];
                    if (options.bytes !== $Array)
                        object.routingInfo = $util.newBuffer(object.routingInfo);
                }
                if ($util.Long) {
                    let long = new $util.Long(0, 0, true);
                    object.lastAccountSyncTimestamp = options.longs === $String ? long.toString() : options.longs === $Number ? long.toNumber() : typeof $BigInt !== "undefined" && options.longs === $BigInt ? long.toBigInt() : long;
                } else
                    object.lastAccountSyncTimestamp = options.longs === $String ? "0" : typeof $BigInt !== "undefined" && options.longs === $BigInt ? $BigInt("0") : 0;
                object.nextPreKeyId = 0;
                object.firstUnuploadedPreKeyId = 0;
                object.dnsDomain = "";
            }
            if (message.noiseKey != null && $Object.hasOwnProperty.call(message, "noiseKey"))
                object.noiseKey = $root.authproto.KeyPair.toObject(message.noiseKey, options, _depth + 1);
            if (message.signedIdentityKey != null && $Object.hasOwnProperty.call(message, "signedIdentityKey"))
                object.signedIdentityKey = $root.authproto.KeyPair.toObject(message.signedIdentityKey, options, _depth + 1);
            if (message.signedPreKey != null && $Object.hasOwnProperty.call(message, "signedPreKey"))
                object.signedPreKey = $root.authproto.SignedPreKey.toObject(message.signedPreKey, options, _depth + 1);
            if (message.registrationId != null && $Object.hasOwnProperty.call(message, "registrationId"))
                object.registrationId = message.registrationId;
            if (message.advSecretKey != null && $Object.hasOwnProperty.call(message, "advSecretKey"))
                object.advSecretKey = message.advSecretKey;
            if (message.registered != null && $Object.hasOwnProperty.call(message, "registered"))
                object.registered = message.registered;
            if (message.platform != null && $Object.hasOwnProperty.call(message, "platform"))
                object.platform = message.platform;
            if (message.signalIdentities && message.signalIdentities.length) {
                object.signalIdentities = $Array(message.signalIdentities.length);
                for (let j = 0; j < message.signalIdentities.length; ++j)
                    object.signalIdentities[j] = $root.authproto.SignalIdentity.toObject(message.signalIdentities[j], options, _depth + 1);
            }
            if (message.account != null && $Object.hasOwnProperty.call(message, "account"))
                object.account = $root.authproto.Account.toObject(message.account, options, _depth + 1);
            if (message.me != null && $Object.hasOwnProperty.call(message, "me"))
                object.me = $root.authproto.Me.toObject(message.me, options, _depth + 1);
            if (message.routingInfo != null && $Object.hasOwnProperty.call(message, "routingInfo"))
                object.routingInfo = options.bytes === $String ? $util.base64.encode(message.routingInfo, 0, message.routingInfo.length) : options.bytes === $Array ? $Array.prototype.slice.call(message.routingInfo) : message.routingInfo;
            if (message.lastAccountSyncTimestamp != null && $Object.hasOwnProperty.call(message, "lastAccountSyncTimestamp"))
                if (typeof $BigInt !== "undefined" && options.longs === $BigInt)
                    object.lastAccountSyncTimestamp = typeof message.lastAccountSyncTimestamp === "number" ? $BigInt(message.lastAccountSyncTimestamp) : $util.Long.fromBits(message.lastAccountSyncTimestamp.low >>> 0, message.lastAccountSyncTimestamp.high >>> 0, true).toBigInt();
                else if (typeof message.lastAccountSyncTimestamp === "number")
                    object.lastAccountSyncTimestamp = options.longs === $String ? $String(message.lastAccountSyncTimestamp) : message.lastAccountSyncTimestamp;
                else
                    object.lastAccountSyncTimestamp = options.longs === $String ? $util.Long.prototype.toString.call(message.lastAccountSyncTimestamp) : options.longs === $Number ? new $util.LongBits(message.lastAccountSyncTimestamp.low >>> 0, message.lastAccountSyncTimestamp.high >>> 0).toNumber(true) : message.lastAccountSyncTimestamp;
            if (message.nextPreKeyId != null && $Object.hasOwnProperty.call(message, "nextPreKeyId"))
                object.nextPreKeyId = message.nextPreKeyId;
            if (message.firstUnuploadedPreKeyId != null && $Object.hasOwnProperty.call(message, "firstUnuploadedPreKeyId"))
                object.firstUnuploadedPreKeyId = message.firstUnuploadedPreKeyId;
            if (message.dnsDomain != null && $Object.hasOwnProperty.call(message, "dnsDomain"))
                object.dnsDomain = message.dnsDomain;
            return object;
        };

        /**
         * Converts this Creds to JSON.
         * @function toJSON
         * @memberof authproto.Creds
         * @instance
         * @returns {Object.<string,*>} JSON object
         */
        Creds.prototype.toJSON = function() {
            return Creds.toObject(this, $protobuf.util.toJSONOptions);
        };

        /**
         * Gets the type url for Creds
         * @function getTypeUrl
         * @memberof authproto.Creds
         * @static
         * @param {string} [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns {string} The type url
         */
        Creds.getTypeUrl = function(prefix) {
            if (prefix === $undefined)
                prefix = "type.googleapis.com";
            return prefix + "/authproto.Creds";
        };

        return Creds;
    })();

    return authproto;
})();

export {
  $root as default
};
