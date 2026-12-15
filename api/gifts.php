<?php
// GET api/gifts.php -> {gifts:[{code, name, description, earned, earned_at}]}
// The catalog is public; earned flags need a signed-in player. Gifts are only written by
// sessions.php when a run completes, so there is no POST here.

require_once __DIR__ . '/lib.php';

require_method('GET');
$uid = current_user_id();
$rows = q('SELECT g.code, g.name, g.description, ug.earned_at
           FROM gifts g LEFT JOIN user_gifts ug ON ug.gift_code = g.code AND ug.user_id = ?
           ORDER BY g.code', [$uid ?? 0])->fetchAll();
respond([
    'signed_in' => $uid !== null,
    'gifts' => array_map(function ($r) {
        return [
            'code'        => $r['code'],
            'name'        => $r['name'],
            'description' => $r['description'],
            'earned'      => $r['earned_at'] !== null,
            'earned_at'   => $r['earned_at'],
        ];
    }, $rows),
]);
