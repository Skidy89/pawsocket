import * as $protobuf from "protobufjs";
import Long = require("long");

/** Namespace authproto. */
export namespace authproto {

    /**
     * Properties of a KeyPair.
     * @deprecated Use authproto.KeyPair.$Properties instead.
     */
    interface IKeyPair extends authproto.KeyPair.$Properties {
    }

    /** Represents a KeyPair. */
    class KeyPair {

        /**
         * Constructs a new KeyPair.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.KeyPair.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** KeyPair pubKey. */
        pubKey: Uint8Array;

        /** KeyPair privKey. */
        privKey: Uint8Array;

        /**
         * Creates a new KeyPair instance using the specified properties.
         * @param [properties] Properties to set
         * @returns KeyPair instance
         */
        static create(properties: authproto.KeyPair.$Shape): authproto.KeyPair & authproto.KeyPair.$Shape;
        static create(properties?: authproto.KeyPair.$Properties): authproto.KeyPair;

        /**
         * Encodes the specified KeyPair message. Does not implicitly {@link authproto.KeyPair.verify|verify} messages.
         * @param message KeyPair message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.KeyPair.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes a KeyPair message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.KeyPair & authproto.KeyPair.$Shape} KeyPair
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.KeyPair & authproto.KeyPair.$Shape;

        /**
         * Creates a KeyPair message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns KeyPair
         */
        static fromObject(object: { [k: string]: any }): authproto.KeyPair;

        /**
         * Creates a plain object from a KeyPair message. Also converts values to other types if specified.
         * @param message KeyPair
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.KeyPair, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this KeyPair to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for KeyPair
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace KeyPair {

        /** Properties of a KeyPair. */
        interface $Properties {

            /** KeyPair pubKey */
            pubKey: Uint8Array;

            /** KeyPair privKey */
            privKey: Uint8Array;

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of a KeyPair. */
        type $Shape = authproto.KeyPair.$Properties;
    }

    /**
     * Properties of a SignedPreKey.
     * @deprecated Use authproto.SignedPreKey.$Properties instead.
     */
    interface ISignedPreKey extends authproto.SignedPreKey.$Properties {
    }

    /** Represents a SignedPreKey. */
    class SignedPreKey {

        /**
         * Constructs a new SignedPreKey.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.SignedPreKey.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** SignedPreKey keyPair. */
        keyPair: authproto.KeyPair.$Properties;

        /** SignedPreKey signature. */
        signature: Uint8Array;

        /** SignedPreKey keyId. */
        keyId: number;

        /**
         * Creates a new SignedPreKey instance using the specified properties.
         * @param [properties] Properties to set
         * @returns SignedPreKey instance
         */
        static create(properties: authproto.SignedPreKey.$Shape): authproto.SignedPreKey & authproto.SignedPreKey.$Shape;
        static create(properties?: authproto.SignedPreKey.$Properties): authproto.SignedPreKey;

        /**
         * Encodes the specified SignedPreKey message. Does not implicitly {@link authproto.SignedPreKey.verify|verify} messages.
         * @param message SignedPreKey message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.SignedPreKey.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes a SignedPreKey message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.SignedPreKey & authproto.SignedPreKey.$Shape} SignedPreKey
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.SignedPreKey & authproto.SignedPreKey.$Shape;

        /**
         * Creates a SignedPreKey message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns SignedPreKey
         */
        static fromObject(object: { [k: string]: any }): authproto.SignedPreKey;

        /**
         * Creates a plain object from a SignedPreKey message. Also converts values to other types if specified.
         * @param message SignedPreKey
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.SignedPreKey, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this SignedPreKey to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for SignedPreKey
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace SignedPreKey {

        /** Properties of a SignedPreKey. */
        interface $Properties {

            /** SignedPreKey keyPair */
            keyPair: authproto.KeyPair.$Properties;

            /** SignedPreKey signature */
            signature: Uint8Array;

            /** SignedPreKey keyId */
            keyId: number;

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of a SignedPreKey. */
        type $Shape = authproto.SignedPreKey.$Properties;
    }

    /**
     * Properties of a SignalIdentity.
     * @deprecated Use authproto.SignalIdentity.$Properties instead.
     */
    interface ISignalIdentity extends authproto.SignalIdentity.$Properties {
    }

    /** Represents a SignalIdentity. */
    class SignalIdentity {

        /**
         * Constructs a new SignalIdentity.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.SignalIdentity.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** SignalIdentity name. */
        name: string;

        /** SignalIdentity deviceId. */
        deviceId: number;

        /** SignalIdentity identifierKey. */
        identifierKey: Uint8Array;

        /**
         * Creates a new SignalIdentity instance using the specified properties.
         * @param [properties] Properties to set
         * @returns SignalIdentity instance
         */
        static create(properties: authproto.SignalIdentity.$Shape): authproto.SignalIdentity & authproto.SignalIdentity.$Shape;
        static create(properties?: authproto.SignalIdentity.$Properties): authproto.SignalIdentity;

        /**
         * Encodes the specified SignalIdentity message. Does not implicitly {@link authproto.SignalIdentity.verify|verify} messages.
         * @param message SignalIdentity message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.SignalIdentity.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes a SignalIdentity message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.SignalIdentity & authproto.SignalIdentity.$Shape} SignalIdentity
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.SignalIdentity & authproto.SignalIdentity.$Shape;

        /**
         * Creates a SignalIdentity message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns SignalIdentity
         */
        static fromObject(object: { [k: string]: any }): authproto.SignalIdentity;

        /**
         * Creates a plain object from a SignalIdentity message. Also converts values to other types if specified.
         * @param message SignalIdentity
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.SignalIdentity, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this SignalIdentity to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for SignalIdentity
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace SignalIdentity {

        /** Properties of a SignalIdentity. */
        interface $Properties {

            /** SignalIdentity name */
            name: string;

            /** SignalIdentity deviceId */
            deviceId: number;

            /** SignalIdentity identifierKey */
            identifierKey: Uint8Array;

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of a SignalIdentity. */
        type $Shape = authproto.SignalIdentity.$Properties;
    }

    /**
     * Properties of an Account.
     * @deprecated Use authproto.Account.$Properties instead.
     */
    interface IAccount extends authproto.Account.$Properties {
    }

    /** Represents an Account. */
    class Account {

        /**
         * Constructs a new Account.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.Account.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** Account details. */
        details: Uint8Array;

        /** Account accountSignatureKey. */
        accountSignatureKey: Uint8Array;

        /** Account accountSignature. */
        accountSignature: Uint8Array;

        /** Account deviceSignature. */
        deviceSignature: Uint8Array;

        /**
         * Creates a new Account instance using the specified properties.
         * @param [properties] Properties to set
         * @returns Account instance
         */
        static create(properties: authproto.Account.$Shape): authproto.Account & authproto.Account.$Shape;
        static create(properties?: authproto.Account.$Properties): authproto.Account;

        /**
         * Encodes the specified Account message. Does not implicitly {@link authproto.Account.verify|verify} messages.
         * @param message Account message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.Account.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes an Account message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.Account & authproto.Account.$Shape} Account
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.Account & authproto.Account.$Shape;

        /**
         * Creates an Account message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns Account
         */
        static fromObject(object: { [k: string]: any }): authproto.Account;

        /**
         * Creates a plain object from an Account message. Also converts values to other types if specified.
         * @param message Account
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.Account, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this Account to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for Account
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace Account {

        /** Properties of an Account. */
        interface $Properties {

            /** Account details */
            details?: (Uint8Array|null);

            /** Account accountSignatureKey */
            accountSignatureKey?: (Uint8Array|null);

            /** Account accountSignature */
            accountSignature?: (Uint8Array|null);

            /** Account deviceSignature */
            deviceSignature?: (Uint8Array|null);

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of an Account. */
        type $Shape = authproto.Account.$Properties;
    }

    /**
     * Properties of a Me.
     * @deprecated Use authproto.Me.$Properties instead.
     */
    interface IMe extends authproto.Me.$Properties {
    }

    /** Represents a Me. */
    class Me {

        /**
         * Constructs a new Me.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.Me.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** Me id. */
        id: string;

        /** Me name. */
        name: string;

        /** Me lid. */
        lid: string;

        /**
         * Creates a new Me instance using the specified properties.
         * @param [properties] Properties to set
         * @returns Me instance
         */
        static create(properties: authproto.Me.$Shape): authproto.Me & authproto.Me.$Shape;
        static create(properties?: authproto.Me.$Properties): authproto.Me;

        /**
         * Encodes the specified Me message. Does not implicitly {@link authproto.Me.verify|verify} messages.
         * @param message Me message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.Me.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes a Me message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.Me & authproto.Me.$Shape} Me
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.Me & authproto.Me.$Shape;

        /**
         * Creates a Me message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns Me
         */
        static fromObject(object: { [k: string]: any }): authproto.Me;

        /**
         * Creates a plain object from a Me message. Also converts values to other types if specified.
         * @param message Me
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.Me, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this Me to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for Me
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace Me {

        /** Properties of a Me. */
        interface $Properties {

            /** Me id */
            id: string;

            /** Me name */
            name?: (string|null);

            /** Me lid */
            lid?: (string|null);

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of a Me. */
        type $Shape = authproto.Me.$Properties;
    }

    /**
     * Properties of a Creds.
     * @deprecated Use authproto.Creds.$Properties instead.
     */
    interface ICreds extends authproto.Creds.$Properties {
    }

    /** Represents a Creds. */
    class Creds {

        /**
         * Constructs a new Creds.
         * @param [properties] Properties to set
         */
        constructor(properties?: authproto.Creds.$Properties);

        /** Unknown fields preserved while decoding when enabled */
        $unknowns?: Uint8Array[];

        /** Creds noiseKey. */
        noiseKey: authproto.KeyPair.$Properties;

        /** Creds signedIdentityKey. */
        signedIdentityKey: authproto.KeyPair.$Properties;

        /** Creds signedPreKey. */
        signedPreKey: authproto.SignedPreKey.$Properties;

        /** Creds registrationId. */
        registrationId: number;

        /** Creds advSecretKey. */
        advSecretKey: string;

        /** Creds registered. */
        registered: boolean;

        /** Creds platform. */
        platform: string;

        /** Creds signalIdentities. */
        signalIdentities: authproto.SignalIdentity.$Properties[];

        /** Creds account. */
        account?: (authproto.Account.$Properties|null);

        /** Creds me. */
        me?: (authproto.Me.$Properties|null);

        /** Creds routingInfo. */
        routingInfo: Uint8Array;

        /** Creds lastAccountSyncTimestamp. */
        lastAccountSyncTimestamp: (number|Long);

        /** Creds nextPreKeyId. */
        nextPreKeyId: number;

        /** Creds firstUnuploadedPreKeyId. */
        firstUnuploadedPreKeyId: number;

        /** Creds dnsDomain. */
        dnsDomain: string;

        /**
         * Creates a new Creds instance using the specified properties.
         * @param [properties] Properties to set
         * @returns Creds instance
         */
        static create(properties: authproto.Creds.$Shape): authproto.Creds & authproto.Creds.$Shape;
        static create(properties?: authproto.Creds.$Properties): authproto.Creds;

        /**
         * Encodes the specified Creds message. Does not implicitly {@link authproto.Creds.verify|verify} messages.
         * @param message Creds message or plain object to encode
         * @param [writer] Writer to encode to
         * @returns Writer
         */
        static encode(message: authproto.Creds.$Properties, writer?: $protobuf.Writer): $protobuf.Writer;

        /**
         * Decodes a Creds message from the specified reader or buffer.
         * @param reader Reader or buffer to decode from
         * @param [length] Message length if known beforehand
         * @returns {authproto.Creds & authproto.Creds.$Shape} Creds
         * @throws {Error} If the payload is not a reader or valid buffer
         * @throws {$protobuf.util.ProtocolError} If required fields are missing
         */
        static decode(reader: ($protobuf.Reader|Uint8Array), length?: number): authproto.Creds & authproto.Creds.$Shape;

        /**
         * Creates a Creds message from a plain object. Also converts values to their respective internal types.
         * @param object Plain object
         * @returns Creds
         */
        static fromObject(object: { [k: string]: any }): authproto.Creds;

        /**
         * Creates a plain object from a Creds message. Also converts values to other types if specified.
         * @param message Creds
         * @param [options] Conversion options
         * @returns Plain object
         */
        static toObject(message: authproto.Creds, options?: $protobuf.IConversionOptions): { [k: string]: any };

        /**
         * Converts this Creds to JSON.
         * @returns JSON object
         */
        toJSON(): { [k: string]: any };

        /**
         * Gets the type url for Creds
         * @param [prefix] Custom type url prefix, defaults to `"type.googleapis.com"`
         * @returns The type url
         */
        static getTypeUrl(prefix?: string): string;
    }

    namespace Creds {

        /** Properties of a Creds. */
        interface $Properties {

            /** Creds noiseKey */
            noiseKey: authproto.KeyPair.$Properties;

            /** Creds signedIdentityKey */
            signedIdentityKey: authproto.KeyPair.$Properties;

            /** Creds signedPreKey */
            signedPreKey: authproto.SignedPreKey.$Properties;

            /** Creds registrationId */
            registrationId: number;

            /** Creds advSecretKey */
            advSecretKey: string;

            /** Creds registered */
            registered?: (boolean|null);

            /** Creds platform */
            platform?: (string|null);

            /** Creds signalIdentities */
            signalIdentities?: (authproto.SignalIdentity.$Properties[]|null);

            /** Creds account */
            account?: (authproto.Account.$Properties|null);

            /** Creds me */
            me?: (authproto.Me.$Properties|null);

            /** Creds routingInfo */
            routingInfo?: (Uint8Array|null);

            /** Creds lastAccountSyncTimestamp */
            lastAccountSyncTimestamp?: (number|Long|null);

            /** Creds nextPreKeyId */
            nextPreKeyId?: (number|null);

            /** Creds firstUnuploadedPreKeyId */
            firstUnuploadedPreKeyId?: (number|null);

            /** Creds dnsDomain */
            dnsDomain?: (string|null);

            /** Unknown fields preserved while decoding when enabled */
            $unknowns?: Uint8Array[];
        }

        /** Shape of a Creds. */
        type $Shape = authproto.Creds.$Properties;
    }
}
